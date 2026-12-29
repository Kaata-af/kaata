package livelink

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	ledger "github.com/matee/kaata-backend/internal/sync"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestFullStatementCache(t *testing.T) {
	var cache statementCache
	var rev [32]byte
	data := &snapshot{LiveStatement: &ledger.LiveStatement{Entries: make([]ledger.LiveEntry, 10000)}}
	var first [32]byte
	for i := 0; i < 16; i++ {
		key := [32]byte{byte(i)}
		if hit, wait := cache.acquire(key, rev); hit != nil || wait != nil {
			t.Fatal("unexpected builder")
		}
		_, wait := cache.acquire(key, rev)
		if wait == nil {
			t.Fatal("second reader did not wait")
		}
		cache.finish(key, rev, data)
		select {
		case <-wait.done:
		default:
			t.Fatal("waiter not woken")
		}
		if hit, _ := cache.acquire(key, rev); hit != data || len(hit.Entries) != 10000 {
			t.Fatal("older page lost")
		}
		if cache.bytes > cacheLimit {
			t.Fatal("cache exceeded limit")
		}
	}
	if cache.byKey[first] != nil {
		t.Fatal("oldest link retained")
	}
}

func TestReaderLimits(t *testing.T) {
	// Keep every request in the same minute, even on a slow builder.
	synctest.Test(t, func(t *testing.T) {
		router := chi.NewRouter()
		router.Use(httpx.RealIP)
		New(nil, "", "").Public(router)
		check := func(ip, visitor, token string, want int) {
			t.Helper()
			req := httptest.NewRequest("GET", publicPath+token, nil)
			req.RemoteAddr = ip + ":4000"
			if visitor != "" {
				req.Header.Set("X-Kaata-Visitor-IP", visitor)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			if w.Code != want || w.Header().Get("Referrer-Policy") != "no-referrer" {
				t.Fatalf("address %s visitor %q link %s got %d, want %d", ip, visitor, token, w.Code, want)
			}
		}

		// Two visitors behind the same website share only the link's 600 reads.
		const site = "192.0.2.1"
		const first = "198.51.100.1"
		for range 300 {
			check(site, first, "shared", 404)
		}
		check(site, first, "another", 429)
		for range 300 {
			check(site, "2001:db8:1::1", "shared", 404)
		}
		check(site, "2001:db8:1::2", "another", 429)
		check(site, "2001:db8:2::1", "shared", 429)
		check(site, "2001:db8:2::1", "another", 404)

		// A forged header cannot spend another caller's visitor budget.
		const direct = "192.0.2.2"
		const stranger = "198.51.100.2"
		for range 300 {
			check(direct, stranger, "direct", 404)
		}
		check(direct, stranger, "another", 429)
		check(site, stranger, "another", 404)
		check(stranger, "", "another", 404)

		// Missing and malformed addresses share the direct caller's budget.
		for range 150 {
			check(direct, "", "fallback", 404)
			check(direct, uuid.NewString(), "fallback", 404)
		}
		check(direct, "", "another", 429)
		check(direct, "198.51.100.1, 198.51.100.2", "another", 429)

		// Change both the claimed visitor and the link to hit only the ceiling.
		for i := range 3000 {
			check("192.0.2.3", fmt.Sprintf("203.0.%d.%d", i/256, i%256), fmt.Sprintf("link-%d", i), 404)
		}
		check("192.0.2.3", first, "another", 429)
		check("192.0.2.4", first, "another", 404)
	})
}

func TestLiveLink(t *testing.T) {
	ctx := t.Context()
	db := testutil.ConnectTestDB(t)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	id := uuid.NewString
	owner, member, device, book, rel, user, other, otherUser := id(), id(), id(), id(), id(), id(), id(), id()
	for _, who := range []string{owner, member} {
		exec(`INSERT INTO accounts(id,google_sub,email,name) VALUES($1,$2,'test@invalid.test','SecretAuthor')`, who, id())
	}
	exec(`INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Shop','AFN')`, book, owner)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,accepted_at) VALUES($1,$2,'owner',now()),($1,$3,'viewer',now())`, book, owner, member)
	seq := 0
	event := func(kind, target, relation string, data any) {
		t.Helper()
		seq++
		raw, err := json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
		exec(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,target_id,relationship_id,event_type,payload,server_seq)
  VALUES(gen_random_uuid(),$1,$2,0,$3,$3,$4,$5,$6,$7,$8,$9)`, book, int64(10000+seq), device, owner, target, relation, kind, raw, seq)
	}
	type obj = map[string]any
	event("person_added", user, rel, obj{"user_id": user, "name": "Aziz", "phone_e164": "+93777123456", "customer_number": "947263"})
	exec(`UPDATE events SET customer_number_verified=true WHERE vault_id=$1 AND relationship_id=$2`, book, rel)
	event("person_added", otherUser, other, obj{"user_id": otherUser, "name": "SecretNeighbor"})
	event("person_note_set", rel, rel, obj{"note": "SecretInstructions"})
	entry := func(relation, side, currency, amount, note string, at int, fields obj) string {
		key := id()
		data := obj{"entry_id": key, "relationship_id": relation, "type": side, "amount_afn": json.Number(amount), "currency": currency, "occurred_at_ms": at, "note": note}
		for k, v := range fields {
			data[k] = v
		}
		event("entry_created", key, relation, data)
		return key
	}
	obsolete := entry(rel, "debt", "AFN", "12.34", "Old words", 100, nil)
	event("entry_amended", obsolete, rel, obj{"changes": obj{"amount_afn": 13.14, "note": "Signed <script>word</script>"}})
	entry(rel, "payment", "AFN", "13.14", "Paid +93777123456", 101, nil)
	event("entry_settled", rel, rel, obj{"settled_at_ms": 102, "currency": "AFN"})
	deleted := entry(rel, "debt", "AFN", "99", "SecretDeleted", 105, nil)
	event("entry_deleted", deleted, rel, obj{})
	moved := entry(rel, "debt", "USD", "40.03", "SecretMoved", 105, nil)
	move := id()
	event("entry_deleted", moved, rel, obj{"entry_move_id": move, "move_before": obj{"note": "SecretMoved"}})
	entry(other, "debt", "USD", "40.03", "SecretMoved", 105, obj{"entry_move_id": move})
	sale := entry(rel, "debt", "USD", "7.35", "SecretSale", 106, obj{"bill_balance": true})
	// The sale holds private costs. Only the corresponding debt is public.
	exec(`INSERT INTO book_transactions(vault_id,revision,id,base_revision,mutation_id,account_id,kind,amount_minor,currency,occurred_on,category,note,deleted,stock,payment_method,bill)
	  VALUES($1,1,$2,0,$3,$4,'sale',735,'USD','2024-02-29','','',false,'[]','cash',$5::jsonb)`,
		book, id(), id(), owner, obj{"entry_id": sale, "customer_id": user, "relationship_id": rel, "customer": "Aziz",
			"discount_minor": 0, "paid_minor": 0, "items": []obj{{"name": "SecretGoods", "qty_milli": 1000, "unit_minor": 735, "unit_cost_minor": 987654321}}})
	const secret = "live-test-only-session-authentication"
	h := New(db, "https://kaata.af", "")
	httpx.SetAccountIDResolver(func(r *http.Request) string { c, _ := auth.ClaimsFromContext(r.Context()); return c.AccountID })
	router := chi.NewRouter()
	h.Public(router)
	router.Group(func(r chi.Router) { r.Use(auth.RequireSession(secret)); h.Protected(r) })
	path := "/v1/vaults/" + book + "/live-links/" + rel
	generation := func() int64 {
		t.Helper()
		var g int64
		if err := db.QueryRow(ctx, "SELECT COALESCE(max(generation),0) FROM live_links WHERE vault_id=$1", book).Scan(&g); err != nil {
			t.Fatal(err)
		}
		return g
	}
	request := func(who, route, action, key string, reviewed ...int64) *httptest.ResponseRecorder {
		method := "GET"
		op := change{Action: action, Request: key}
		if action != "" {
			method = "POST"
			if op.guarded() {
				if len(reviewed) == 0 {
					reviewed = []int64{generation()}
				}
				if reviewed[0] >= 0 {
					op.Expected = &reviewed[0]
				}
			}
		}
		body, _ := json.Marshal(op)
		req := httptest.NewRequest(method, route, bytes.NewReader(body))
		if who != "" {
			token, err := auth.SignSession(secret, who, id(), "google", "test")
			if err != nil {
				panic(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	address := func(w *httptest.ResponseRecorder) string {
		t.Helper()
		var s state
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &s) != nil {
			t.Fatalf("management %d: %s", w.Code, w.Body)
		}
		if s.URL == nil {
			return ""
		}
		return strings.TrimPrefix(*s.URL, "https://kaata.af")
	}
	if request("", path, "", "").Code != 401 || request(id(), path, "create", id()).Code != 403 || request(owner, path+"bad", "create", id()).Code != 400 {
		t.Fatal("authorization or input")
	}
	if w := request(owner, strings.Replace(path, rel, id(), 1), "create", id()); w.Code != 409 || !strings.Contains(w.Body.String(), "not_synced") {
		t.Fatalf("missing customer %d %s", w.Code, w.Body)
	}
	if address(request(owner, path, "", "")) != "" {
		t.Fatal("GET activated link")
	}
	// A state read must not queue behind a write to another customer.
	lock, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Rollback(ctx)
	if _, err = lock.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "credit-vault:"+book); err != nil {
		t.Fatal(err)
	}
	readCtx, stopRead := context.WithTimeout(ctx, 3*time.Second)
	defer stopRead()
	if _, err := h.apply(readCtx, &auth.SessionClaims{AccountID: owner, InstallID: device}, book, rel, change{}); err != nil {
		t.Fatal("state read blocked by publication lock", err)
	}
	if err := lock.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	keys := []string{id(), id()}
	replies := make(chan *httptest.ResponseRecorder, 2)
	for i, who := range []string{member, owner} {
		go func() { replies <- request(who, path, "create", keys[i], 0) }()
	}
	live := address(<-replies)
	if !strings.HasPrefix(live, publicPath) || address(<-replies) != live || address(request(owner, path, "create", keys[1])) != live || address(request(member, path, "", "")) != live {
		t.Fatal("concurrent publication or replay")
	}
	var nonce []byte
	if err := db.QueryRow(ctx, "SELECT nonce FROM live_links WHERE vault_id=$1", book).Scan(&nonce); err != nil {
		t.Fatal(err)
	}
	if live != publicPath+base64.RawURLEncoding.EncodeToString(nonce) || len(nonce) != 24 || !bytes.Equal(nonce, parseToken(strings.TrimPrefix(live, publicPath))) {
		t.Fatal("address must be the stored random value")
	}
	replica := New(db, "https://kaata.af", "")
	if _, err := replica.statement(ctx, nonce); err != nil {
		t.Fatal(err)
	}
	key := sha256.Sum256(nonce)
	h.cache.acquire(key, [32]byte{})
	if _, wait, err := h.lookup(ctx, nonce, nil); err != nil || wait == nil {
		t.Fatal("missing concurrent reader")
	}
	waitCtx, cancel := context.WithTimeout(ctx, 100*time.Millisecond)
	defer cancel()
	if _, err := h.statement(waitCtx, nonce); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("reader cancellation %v", err)
	}
	h.cache.finish(key, [32]byte{}, nil)
	warm, err := h.statement(ctx, nonce)
	if err != nil {
		t.Fatal(err)
	}
	if again, err := h.statement(ctx, nonce); err != nil || again != warm {
		t.Fatal("identical revision was replayed")
	}
	rev := h.cache.byKey[key].Value.(*cached).revision
	h.cache.drop(h.cache.byKey[key])
	h.cache.acquire(key, rev)
	_, waiting, err := h.lookup(ctx, nonce, nil)
	if err != nil || waiting == nil {
		t.Fatal("expected reader waiting on oversized build", err)
	}
	oversized := &snapshot{LiveStatement: &ledger.LiveStatement{Entries: make([]ledger.LiveEntry, 131072)}}
	h.cache.finish(key, rev, oversized)
	<-waiting.done
	if h.cache.bytes != 0 || len(h.cache.building) != 0 {
		t.Fatal("oversized statement retained")
	}
	if hit, next, err := h.lookup(ctx, nonce, waiting); err != nil || next != nil || hit != oversized {
		t.Fatal("waiter replayed oversized statement", err)
	}
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	httpx.Logger(router).ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", live, nil))
	log.SetOutput(old)
	if strings.Contains(logs.String(), strings.TrimPrefix(live, publicPath)) {
		t.Fatal("token logged")
	}
	read := func(route string) page {
		t.Helper()
		w := request("", route, "", "")
		var data page
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil {
			_, err := h.statement(ctx, parseToken(strings.TrimPrefix(live, publicPath)))
			t.Fatalf("statement %d %s (%v)", w.Code, w.Body, err)
		}
		return data
	}
	checkNotes := func(want bool, examples ...string) {
		t.Helper()
		for _, suffix := range []string{"", "?format=json"} {
			body := request("", live+suffix, "", "").Body.String()
			for _, word := range examples {
				if strings.Contains(body, word) != want {
					t.Fatalf("notes %t, %q in %s", want, word, suffix)
				}
			}
			if !want && strings.Contains(body, `"note":`) {
				t.Fatal("note field present by default")
			}
		}
	}
	checkPrivacy := func() {
		t.Helper()
		for _, suffix := range []string{"", "?format=json"} {
			w := request("", live+suffix, "", "")
			body := w.Body.String()
			if w.Code != 200 || !strings.Contains(body, "Aziz") || !strings.Contains(body, "sale") || !strings.Contains(body, "7.35") {
				t.Fatalf("statement status %d, expected sale", w.Code)
			}
			for _, bad := range []string{"93777123456", "947263", "customer_number", "unit_cost_minor", "987654321", "Secret", owner, member, book, rel, user, sale, "Old words", "<script>", "ThirdParty", strings.TrimPrefix(live, publicPath)} {
				if strings.Contains(body, bad) {
					t.Fatalf("private field %s", bad)
				}
			}
			if w.Header().Get("Referrer-Policy") != "no-referrer" || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || !strings.Contains(w.Header().Get("X-Robots-Tag"), "noindex") || !strings.Contains(w.Header().Get("Content-Security-Policy"), "default-src 'none'") {
				t.Fatal("unsafe headers")
			}
			if suffix == "" && strings.Contains(strings.Split(body, "</head>")[0], "7.35") {
				t.Fatal("amount in preview")
			}
		}
	}
	data := read(live + "?format=json")
	if len(data.Entries) != 3 || len(data.Balances) != 2 || data.Balances[0].Amount != "0.00" || data.Balances[1].Amount != "7.35" || data.UpdatedAt <= 0 {
		t.Fatalf("settled %+v", data.LiveStatement)
	}
	checkPrivacy()
	checkNotes(false, "Signed", "Paid")
	if data.Entries[0].Kind != ledger.LiveSale || data.Entries[1].Kind != ledger.LivePayment || data.Entries[2].Kind != ledger.LiveDebt {
		t.Fatal("row kinds")
	}
	toggle := id()
	for _, action := range []string{"create", "renew", "notes_on"} {
		if request(owner, path, action, id(), -1).Code != 400 {
			t.Fatal("missing reviewed generation", action)
		}
	}
	for _, who := range []string{owner, member} {
		w := request(who, path, "notes_on", toggle, 1)
		if address(w) != live || !strings.Contains(w.Body.String(), `"generation":2`) || !strings.Contains(w.Body.String(), `"show_notes":true`) {
			t.Fatal("notes retry")
		}
	}
	checkPrivacy()
	checkNotes(true, "Signed", "Paid")
	if hit, _, err := h.lookup(ctx, nonce, waiting); err != nil || hit == oversized {
		t.Fatal("waiter used an obsolete revision", err)
	}
	if address(request(owner, path, "notes_off", id())) != live || request(member, path, "notes_on", toggle).Code != 404 {
		t.Fatal("stale notes retry")
	}
	checkNotes(false, "Signed", "Paid")
	transfer := id()
	entry(rel, "debt", "AFN", "0.10", "Reopened", 107, obj{"transfer_id": transfer, "transfer_side": "from"})
	entry(other, "payment", "AFN", "0.10", "SecretNeighbor", 107, obj{"transfer_id": transfer, "transfer_side": "to"})
	if data = read(live + "?format=json"); len(data.Entries) != 4 || data.Balances[0].Amount != "0.10" {
		t.Fatal("transfer or new chapter")
	}
	web, err := ledger.NewService(db).WebLedger(ctx, owner, device, book)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, e := range web.Entries {
		if e.RelationshipID != rel || e.IsDeleted || e.DisputedAt != nil {
			continue
		}
		if count >= len(data.Entries) {
			t.Fatal("website entry missing")
		}
		row := data.Entries[count]
		if row.Date != e.CreatedAt || row.Currency != e.Currency || row.Type != e.Type || row.Amount != e.AmountAFN {
			t.Fatal("private website entry mismatch")
		}
		count++
	}
	if count != len(data.Entries) {
		t.Fatal("unexpected private entry")
	}
	checkPrivacy()
	role := id()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,hide_totals) VALUES($1,$2,'Restricted','viewer','{}',true)`, role, book)
	exec(`UPDATE vault_members SET custom_role_id=$1 WHERE account_id=$2`, role, member)
	for _, op := range []string{"", "create", "renew", "off", "notes_on", "notes_off"} {
		if request(member, path, op, id()).Code != 403 {
			t.Fatal("limited seat", op)
		}
	}
	exec(`UPDATE vault_custom_roles SET hide_totals=false WHERE id=$1`, role)
	address(request(owner, path, "notes_on", id()))
	renew := id()
	oldLink := live
	beforeRenew := generation()
	live = address(request(member, path, "renew", renew, beforeRenew))
	if live == oldLink || address(request(member, path, "renew", renew, beforeRenew)) != live {
		t.Fatal("renewal")
	}
	if hit, _, err := h.lookup(ctx, nonce, waiting); err == nil || hit != nil {
		t.Fatal("waiter reused revoked address")
	}
	conflict := func(who, action, key string, reviewed int64) {
		t.Helper()
		w := request(who, path, action, key, reviewed)
		if w.Code != 409 || !strings.Contains(w.Body.String(), `"link_changed"`) || strings.Contains(w.Body.String(), publicPath) {
			t.Fatalf("stale %s: %d %s", action, w.Code, w.Body)
		}
	}
	// A first delivery (or a retry whose first delivery never arrived)
	// must not grant consent to a replacement audience.
	reviewed := generation()
	delayed := id()
	previousAddress := live
	live = address(request(owner, path, "renew", id(), reviewed))
	conflict(member, "notes_on", delayed, reviewed)
	conflict(member, "notes_on", delayed, reviewed)
	conflict(member, "renew", id(), reviewed)
	if previousAddress == live || address(request(owner, path, "", "")) != live || generation() != reviewed+1 {
		t.Fatal("unexpected mutation from delayed request")
	}
	gone := func(route string) {
		t.Helper()
		// Every unavailable link has the same answer, byte for byte: nobody
		// learns whether it was switched off, archived or never made.
		w := request("", route, "", "")
		want := unavailablePage(t, "")
		if strings.Contains(route, "format=json") {
			want = "No longer available\n"
		}
		if w.Code != 404 || w.Body.String() != want {
			t.Fatalf("unavailable %d", w.Code)
		}
	}
	checkNotes(false, "Signed", "Paid", "Reopened")
	gone(oldLink)
	gone(oldLink + "?format=json")
	gone(previousAddress)
	gone(publicPath + "invalid")
	checkLanguage(t, db, h, book, user, owner, live)
	exec(`UPDATE vaults SET archived_at=now()`)
	if request(member, path, "", "").Code != 403 || request(member, path, "off", id()).Code != 403 {
		t.Fatal("archive access must be owner-only")
	}
	exec(`UPDATE vaults SET archived_at=NULL`)
	exec(`UPDATE vault_members SET revoked_at=now() WHERE account_id=$1`, member)
	if request(member, path, "off", id()).Code != 403 {
		t.Fatal("former member")
	}
	checkPrivacy()
	event("person_archived", user, rel, obj{})
	gone(live)
	event("person_unarchived", user, rel, obj{})
	checkPrivacy()
	for _, field := range []string{"archived_at", "purged_at", "pending_delete_at"} {
		exec("UPDATE vaults SET " + field + "=now()")
		gone(live)
		exec("UPDATE vaults SET " + field + "=NULL")
		checkPrivacy()
	}
	for _, field := range []string{"disabled_at", "pending_delete_at"} {
		exec("UPDATE accounts SET "+field+"=now() WHERE id=$1", owner)
		gone(live)
		exec("UPDATE accounts SET "+field+"=NULL WHERE id=$1", owner)
		checkPrivacy()
	}
	event("vault_setting_set", book, rel, obj{"key": "share_bill_links", "value": "false"})
	gone(live)
	if request(owner, path, "create", id()).Code != 403 {
		t.Fatal("sharing disabled")
	}
	disabled := request(owner, path, "", "")
	if address(disabled) != "" || !strings.Contains(disabled.Body.String(), `"active":true`) {
		t.Fatal("disabled sharing should allow discovery without revealing the URL")
	}
	event("vault_setting_set", book, rel, obj{"key": "share_bill_links", "value": "true"})
	checkPrivacy()
	tab := id()
	exec(`INSERT INTO tabs(id,currency,rev) VALUES($1,'AFN',2)`, tab)
	exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order) VALUES($1,'a','sample',$2,$3,$4,now(),108,1)`, tab, owner, book, rel)
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,note,occurred_at_ms,status) VALUES
 (gen_random_uuid(),$1,1,1,'b','b_to_a',1234,'Shared',110,'accepted'),(gen_random_uuid(),$1,2,2,'a','a_to_b',999,'SecretPending',111,'pending')`, tab)
	compare := func() {
		t.Helper()
		web, err := ledger.NewService(db).WebLedger(ctx, owner, device, book)
		if err != nil {
			t.Fatal(err)
		}
		got := read(live + "?format=json")
		for _, p := range web.People {
			if p.RelationshipID != rel {
				continue
			}
			if p.Shared == nil || len(p.Shared.Balances) != len(got.Balances) {
				t.Fatal("shared balance missing")
			}
			for i, b := range p.Shared.Balances {
				if got.Balances[i].Amount != b.Recorded || got.Balances[i].Currency != b.Currency {
					t.Fatal("website mismatch")
				}
			}
			return
		}
		t.Fatal("customer not found")
	}
	compare()
	checkPrivacy()
	if got := read(live + "?format=json"); len(got.Entries) != 2 || got.Balances[0].Amount != "-12.34" {
		t.Fatal("opening cut or pending proposal")
	}
	checkNotes(false, "Shared")
	address(request(owner, path, "notes_on", id()))
	checkPrivacy()
	checkNotes(true, "Shared")
	exec(`UPDATE tab_entries SET status='accepted',note='Reviewed',rev=3 WHERE seq=2`)
	exec(`UPDATE tabs SET rev=3,closed_at=now(),closed_by='a'`)
	hawala := id()
	leg := entry(rel, "payment", "AFN", "0.01", "Custom route to ThirdParty", 115, obj{"hawala_id": hawala})
	exec(`INSERT INTO book_hawalas(vault_id,revision,id,account_id,data)
	 VALUES($1,1,$2,$3,jsonb_build_object('id',$2::uuid,'number','REF42','direction','sent'))`, book, hawala, owner)
	exec(`INSERT INTO entry_notes(vault_id,entry_id,note,account_id) VALUES($1,$2,'SecretEditedRoute',$3)`, book, leg, owner)
	checkNotes(true, "REF42", "Reviewed", "Shared")
	if got := read(live + "?format=json"); got.Entries[0].Kind != ledger.LiveHawala {
		t.Fatal("missing hawala kind")
	}
	address(request(owner, path, "notes_off", id()))
	checkNotes(false, "REF42", "Shared", "Reviewed", "ThirdParty")
	checkPrivacy()
	compare()
	for i := 0; i < pageSize; i++ {
		entry(rel, "debt", "USD", "0.01", "Line", 200+i, nil)
	}
	first := read(live + "?format=json")
	last := read(live + "?format=json&page=1&mark=" + first.Mark)
	if first.Mark == "" || last.Changed || !strings.Contains(request("", live, "", "").Body.String(), "mark="+first.Mark) {
		t.Fatal("missing older marker")
	}
	if first.Older != 1 || len(first.Entries) != pageSize || last.Older != 0 || len(last.Entries) != 4 || first.Balances[1].Amount != "7.85" {
		t.Fatal("pagination")
	}
	restart := func() {
		t.Helper()
		got := read(live + "?format=json&page=1&mark=" + first.Mark)
		if !got.Changed || got.Mark == first.Mark || got.Older != 1 || len(got.Entries) != pageSize {
			t.Fatal("changed account did not restart")
		}
		first = got
	}
	added := entry(rel, "debt", "USD", "0.02", "Line", 310, nil)
	restart()
	event("entry_amended", added, rel, obj{"changes": obj{"occurred_at_ms": 120}})
	restart()
	event("entry_deleted", added, rel, obj{})
	restart()
	gone(live + "?page=-1")
	gone(live + "?page=999999999999")
	reviewed = generation()
	event("person_archived", user, rel, obj{})
	off := id()
	if address(request(owner, path, "off", off)) != "" || address(request(owner, path, "off", off)) != "" {
		t.Fatal("off retry")
	}
	event("person_unarchived", user, rel, obj{})
	gone(live)
	if request(owner, path, "create", keys[1]).Code != 404 || request(owner, path, "renew", renew).Code != 404 {
		t.Fatal("stale request reactivated capability")
	}
	conflict(owner, "create", id(), 0)
	conflict(owner, "create", id(), reviewed)
	if address(request(owner, path, "", "")) != "" {
		t.Fatal("first delivery reactivated link after off")
	}
	newLive := address(request(owner, path, "create", id()))
	conflict(owner, "notes_on", id(), reviewed)
	conflict(owner, "renew", id(), reviewed)
	if read(newLive + "?format=json").Entries[0].Note != nil {
		t.Fatal("delayed consent after off and re-create")
	}
	if newLive == live {
		t.Fatal("reused nonce")
	}
	gone(live)
	exec(`UPDATE vaults SET archived_at=now()`)
	status := request(owner, path, "", "")
	if address(status) != "" || !strings.Contains(status.Body.String(), `"active":true`) {
		t.Fatal("archived status")
	}
	for _, action := range []string{"create", "renew", "notes_on", "notes_off"} {
		if request(owner, path, action, id()).Code != 403 {
			t.Fatal("archived publishing")
		}
	}
	if address(request(owner, path, "off", id())) != "" || !strings.Contains(request(owner, path, "", "").Body.String(), `"active":false`) {
		t.Fatal("archive revoke")
	}
	exec(`UPDATE vaults SET archived_at=NULL`)
	gone(newLive)
	gone(oldLink)
	gone(live + "?page=1&mark=" + first.Mark)
	newLive = address(request(owner, path, "create", id()))
	// A large statement used to retain only the first page. Even concurrent
	// readers asking for older entries now get the same complete snapshot.
	exec(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,
		target_id,relationship_id,event_type,payload,server_seq)
	 SELECT gen_random_uuid(),$1,20000+i,0,$2,$2,$3,entry_id,$4,'entry_created',
	 jsonb_build_object('entry_id',entry_id,'relationship_id',$4::uuid,'type','debt','amount_afn',1,
	     'currency','USD','occurred_at_ms',20000+i),$5::bigint+i
	 FROM (SELECT i,gen_random_uuid() AS entry_id FROM generate_series(1,8250) i) batch`,
		book, device, owner, rel, seq)
	largeNonce := parseToken(strings.TrimPrefix(newLive, publicPath))
	const readers = 8
	results := make(chan *snapshot, readers)
	for range readers {
		go func() {
			result, err := h.statement(ctx, largeNonce)
			if err != nil {
				t.Error(err)
			}
			results <- result
		}()
	}
	large := <-results
	for i := 1; i < readers; i++ {
		if <-results != large {
			t.Error("same revision rebuilt twice")
		}
	}
	if large == nil || len(large.Entries) < 8250 {
		t.Fatal("older rows missing")
	}
	for i := 1; i <= 3; i++ {
		older := read(fmt.Sprintf("%s?format=json&page=%d&mark=%s", newLive, i, large.mark))
		if older.Changed || len(older.Entries) != pageSize {
			t.Fatal("large statement page")
		}
	}
	exec(`DELETE FROM events WHERE vault_id=$1`, book)
	exec(`DELETE FROM vaults WHERE vault_id=$1`, book)
	exec(`DELETE FROM accounts WHERE id=$1`, owner)
	gone(newLive)
}
