package sync

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type lostRialReply struct{ *httptest.ResponseRecorder }

func (lostRialReply) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestRialGateUnswitched(t *testing.T) {
	f := newWebUsageFixture(t)
	h := NewHandler(f.svc)
	var compressed bytes.Buffer
	gz := gzip.NewWriter(&compressed)
	if _, err := gz.Write([]byte(`{"vault_id":"` + f.vaultID + `","events":[]}`)); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	var pushContext context.Context
	for _, tc := range []struct {
		path string
		body []byte
		gzip bool
	}{
		{"/v1/sync/credit-alerts/notifications?vault_id=" + f.vaultID, bytes.Repeat([]byte("x"), 1536*1024), false},
		{"/v1/sync/push", compressed.Bytes(), true},
	} {
		req := httptest.NewRequest("POST", tc.path, bytes.NewReader(tc.body))
		req.Header.Set("Authorization", "Bearer "+f.token)
		if tc.gzip {
			req.Header.Set("Content-Encoding", "gzip")
		}
		original := req.Body
		rr := httptest.NewRecorder()
		next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != original {
				t.Fatal("gate replaced body", tc.path)
			}
			body, err := io.ReadAll(r.Body)
			if err != nil || !bytes.Equal(tc.body, body) {
				t.Fatal("gate consumed body", tc.path, err)
			}
			if tc.gzip {
				pushContext = r.Context()
			}
			w.WriteHeader(http.StatusNoContent)
		})
		auth.RequireSession(testJWTSecret)(h.RialGate(next)).ServeHTTP(rr, req)
		if rr.Code != http.StatusNoContent {
			t.Fatal(tc.path, rr.Code)
		}
	}
	// A switch committed after preflight but before the handler acquired its lock.
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO rial_switches(vault_id,seq,request_id,signature,period_units,before_rows,after_hash)
	VALUES($1,1,gen_random_uuid(),'signature','{}','{}','hash')`, f.vaultID); err != nil {
		t.Fatal(err)
	}
	tx, err := f.pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	if err = credit.Lock(pushContext, tx, f.vaultID); err == nil || err.Error() != "book changed during save" {
		t.Fatal("stale preflight", err)
	}
}

func TestRialBookPostgres(t *testing.T) { exerciseRialBook(t, false) }
func TestRialLongHistory(t *testing.T)  { exerciseRialBook(t, true) }

func exerciseRialBook(t *testing.T, long bool) {
	f := newWebUsageFixture(t)
	ctx := t.Context()
	v := f.vaultID
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, sql, append([]any{v}, args...)...); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, "IRR", false, 270, nil); !errors.Is(err, errRialDenied) {
		t.Fatal("never used IRR", err)
	}
	other := uuid.NewString()
	exec(`WITH member AS (INSERT INTO accounts(id,google_sub,email,name) SELECT $2::uuid,gen_random_uuid()::text,'second@example.com','Second' FROM vaults WHERE vault_id=$1 RETURNING id)
 INSERT INTO vault_members(vault_id,account_id,role,accepted_at,invited_at) SELECT $1,id,'editor',NOW(),NOW() FROM member`, other)
	exec(`INSERT INTO installs(install_id,account_id,platform) SELECT gen_random_uuid(),$2,'web' FROM vaults WHERE vault_id=$1`, other)
	exec("UPDATE vaults SET currency='IRR',default_entry_currency='IRR' WHERE vault_id=$1")
	rel := seedCreditContact(t, f.m1Fixture)
	group := uuid.NewString()
	for _, item := range []struct{ kind, target, payload string }{
		{EventGroupCreated, group, `{"name":"Group"}`},
		{EventPersonGroupSet, rel, `{"group_id":"` + group + `"}`},
		{EventPersonDefaultCurrencySet, rel, `{"currency":"IRR"}`},
		{EventPersonNoteSet, rel, `{"note":"fixture"}`},
	} {
		ev := f.event(nil)
		ev.EventType, ev.TargetID, ev.Payload = item.kind, &item.target, json.RawMessage(item.payload)
		if item.target == rel {
			ev.RelationshipID = &rel
		}
		requireAccepted(t, f.push(t, f.signed(t, ev, f.key)), 1)
	}
	removed := creditEntry(f.m1Fixture, rel, "debt", "1.23")
	removed.Payload = json.RawMessage(`{"currency":"IRR","entry_id":"` + *removed.TargetID + `","relationship_id":"` + rel + `","type":"debt","amount_afn":1.23,"occurred_at_ms":1000}`)
	requireAccepted(t, f.push(t, removed), 1)
	del := f.event(nil)
	del.EventType, del.TargetID, del.RelationshipID, del.Payload = EventEntryDeleted, removed.TargetID, &rel, json.RawMessage(`{}`)
	requireAccepted(t, f.push(t, del), 1)
	number := f.event(nil)
	number.EventType, number.TargetID = EventVaultSettingSet, &v
	number.Payload = settingEvent(v, numberPrefix+rel, privateNumber, HLC{}).Payload
	requireAccepted(t, f.push(t, f.signed(t, number, f.key)), 1)
	entry := creditEntry(f.m1Fixture, rel, "debt", "125")
	entry.Payload = json.RawMessage(`{"currency":"IRR","entry_id":"` + *entry.TargetID + `","relationship_id":"` + rel + `","type":"debt","amount_afn":125,"note":null,"occurred_at_ms":1712345678000}`)
	requireAccepted(t, f.push(t, f.signed(t, entry, f.key)), 1)
	settled := f.event(nil)
	settled.EventType = EventEntrySettled
	settled.RelationshipID = &rel
	settled.TargetID = &rel
	settled.Payload = json.RawMessage(`{"currency":"IRR","settled_at_ms":1000}`)
	requireAccepted(t, f.push(t, settled), 1)
	exec(`INSERT INTO customer_credit_limits(vault_id,relationship_id,currency,max_collect_minor,mode,updated_at_ms) VALUES($1,$2,'IRR',90000,'warn',1)`, rel)
	exec(`INSERT INTO customer_credit_alerts(vault_id,relationship_id,groups,updated_at_ms) VALUES($1,$2,'[{"direction":"collect","conditions":[{"currency":"IRR","threshold_minor":1200}]}]',1)`, rel)
	exec(`INSERT INTO cashbook_records(vault_id,revision,kind,id,base_revision,mutation_id,data) VALUES($1,1,'day','IRR-2026-11-01',0,gen_random_uuid(),'{"opening_minor":12000,"counted_minor":13300}')`)
	exec(`INSERT INTO book_transactions(vault_id,revision,id,base_revision,mutation_id,kind,amount_minor,currency,occurred_on,category,note,payment_method,deleted,bill)
 VALUES($1,1,gen_random_uuid(),0,gen_random_uuid(),'sale',1300,'IRR','2026-11-01','','','cash',false,'{"customer":"Test","items":[{"name":"rice","qty_milli":2000,"unit_minor":700}],"paid_minor":1300,"discount_minor":100}')`)
	exec(`INSERT INTO inventory_records(vault_id,revision,kind,id,base_revision,mutation_id,data) VALUES($1,next_inventory_revision($1),'product',gen_random_uuid(),0,gen_random_uuid(),
 '{"name":"eggs","sku":"","category":"","currency":"IRR","unit":"tray","price_minor":600,"cost_minor":300,"opening_milli":1000,"low_milli":0,"archived":false,"sizes":[{"name":"piece","id":"a25ffba4-40dc-49cb-b03e-1ef7574c321e","factor":1,"price_minor":20},{"name":"tray","id":"a25ffba4-40dc-49cb-b03e-1ef7574c321f","factor":30}]}')`)
	exec(`INSERT INTO book_hawalas(vault_id,revision,id,data) VALUES($1,1,'a25ffba4-40dc-49cb-b03e-1ef7574c321e','{"id":"a25ffba4-40dc-49cb-b03e-1ef7574c321e","currency":"IRR","number":"H1","sender":{"name":"A","phone":""},"recipient":{"name":"B","phone":""},"origin":"","district":"","destination":"Test","direction":"sent","amount_minor":900,"commission_minor":20,"commission_payer":"sender","occurred_at_ms":1712345678000}')`)
	preview := func(undo bool) *rialPreview {
		t.Helper()
		got, err := f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, "IRR", undo, 270, nil)
		if err != nil {
			t.Fatal(err)
		}
		return got.(*rialPreview)
	}
	sign := func(p *rialPreview) PushEvent {
		t.Helper()
		ev := f.event(nil)
		ev.HLC.PhysicalMS = time.Now().Add(time.Second).UnixMilli()
		ev.HLC.Logical = p.Version + 1
		ev.EventType = rialEvent
		ev.TargetID = &v
		ev.Payload, _ = json.Marshal(p.Change)
		return f.signed(t, ev, f.key)
	}
	submit := func(ev PushEvent, undo bool) error {
		_, err := f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, "IRR", undo, 270, &ev)
		return err
	}
	if long {
		// A web owner with an Android install, more than one ordinary pull
		// page of signed history and balanced payments across many dates.
		for batch := 0; batch < 6; batch++ {
			var history []PushEvent
			for i := 0; i < 50; i++ {
				kind := []string{"debt", "payment"}[i%2]
				row := creditEntry(f.m1Fixture, rel, kind, "1.20")
				row.Payload = json.RawMessage(`{"currency":"IRR","entry_id":"` + *row.TargetID + `","relationship_id":"` + rel + `","type":"` + kind + `","amount_afn":1.20,"occurred_at_ms":` + jsonNumber(1712345678000+int64(batch*50+i)*86400000) + `}`)
				history = append(history, f.signed(t, row, f.key))
			}
			requireAccepted(t, f.push(t, history...), len(history))
		}
		phone := uuid.NewString()
		exec("INSERT INTO installs(install_id,account_id,app_version,platform) SELECT $2,$3,$4,'android' FROM vaults WHERE vault_id=$1", phone, f.accountID, minimumRialPhone)
		exec("INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub) SELECT $2,$3,'google','active' FROM vaults WHERE vault_id=$1", phone, f.accountID)
		var cursor int64
		if err := f.pool.QueryRow(ctx, "SELECT max(server_seq) FROM events WHERE vault_id=$1", v).Scan(&cursor); err != nil {
			t.Fatal(err)
		}
		if err := f.svc.observeRialPhone(ctx, v, f.accountID, phone, cursor, false); err != nil {
			t.Fatal(err)
		}
		if err := generateSnapshotForVault(ctx, f.pool, snapshotCandidate{vaultID: v}); err != nil {
			t.Fatal(err)
		}
		captureRialPhone(t, f, "long-initial")
		p := preview(false)
		if len(p.Phones) != 1 || p.Phones[0].Status != "ready" || len(p.Blocks) > 0 || p.Before["collect"] != "12500" {
			t.Fatal("long preview", p.Blocks)
		}
		exec("UPDATE installs SET platform='ios' WHERE install_id=$2 AND account_id=$3 AND EXISTS(SELECT 1 FROM vaults WHERE vault_id=$1)", phone, f.accountID)
		if err := submit(sign(p), false); !errors.Is(err, errRialConflict) {
			t.Fatal("a new iPhone must invalidate a ready preview", err)
		}
		exec("UPDATE installs SET platform='android' WHERE install_id=$2 AND account_id=$3 AND EXISTS(SELECT 1 FROM vaults WHERE vault_id=$1)", phone, f.accountID)
		exec("INSERT INTO installs(install_id,account_id,app_version,platform,last_seen_at) SELECT gen_random_uuid(),$2,'3.2.1','ios',now()-interval '91 days' FROM vaults WHERE vault_id=$1", f.accountID)
		confirmed := context.WithValue(ctx, rialUnusedConfirmed{}, true)
		outdated := sign(p)
		if _, err := f.svc.rialSwitch(confirmed, v, f.accountID, f.deviceID, "IRR", false, 270, &outdated); !errors.Is(err, errRialConflict) {
			t.Fatal("old preview admitted a new inactive phone", err)
		}
		changed := sign(preview(false))
		if err := submit(changed, false); !errors.Is(err, errRialConflict) {
			t.Fatal("missing inactive phone acknowledgement", err)
		}
		if _, err := f.svc.rialSwitch(confirmed, v, f.accountID, f.deviceID, "IRR", false, 270, &changed); err != nil {
			t.Fatal(err)
		}
		snapshot, err := f.svc.LatestSnapshot(ctx, v)
		if err != nil || len(snapshot.Entries) != 302 {
			t.Fatal("long snapshot", err)
		}
		captureRialPhone(t, f, "long-switched")
		if err := f.svc.observeRialPhone(ctx, v, f.accountID, phone, cursor, true); err != nil {
			t.Fatal(err)
		}
		u := preview(true)
		if len(u.Blocks) > 0 || !u.CanUndo {
			t.Fatalf("held phone blocked undo: %v", u.Blocks)
		}
		if err := f.svc.observeRialPhone(ctx, v, f.accountID, phone, cursor+1, true); err != nil {
			t.Fatal(err)
		}
		if len(preview(true).Blocks) == 0 {
			t.Fatal("already switched phone with work must block")
		}

		if err := f.svc.observeRialPhone(ctx, v, f.accountID, phone, cursor, true); err != nil {
			t.Fatal(err)
		}
		undoEvent := sign(u)
		if _, err := f.svc.rialSwitch(confirmed, v, f.accountID, f.deviceID, "IRR", true, 270, &undoEvent); err != nil {
			t.Fatal("held undo confirmation", err)
		}
		// A phone with the old capability, even claiming a recent version,
		// must never get a switched book through the web exception.
		exec("UPDATE installs SET platform='android', app_version=$3 WHERE install_id=$2 AND EXISTS(SELECT 1 FROM vaults WHERE vault_id=$1)", f.deviceID, minimumRialPhone)
		request := httptest.NewRequest("GET", "/v1/sync/pull?vault_id="+v, nil)
		request.Header.Set("Authorization", "Bearer "+f.token)
		request.Header.Set("X-Kaata-Rial-Toman", "1")
		result := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(NewHandler(f.svc).RialGate(http.NotFoundHandler())).ServeHTTP(result, request)
		if result.Code != 426 {
			t.Fatal("legacy capability", result.Code)
		}
		for _, tc := range []struct {
			method, suffix string
			want           int
		}{
			{"POST", "/witness", 404}, {"POST", "/leave", 404}, {"POST", "/inventory", 409},
			{"POST", "/tally-attachments/query", 404}, {"GET", "/tally-attachments/private/entry/file", 404},
			{"PUT", "/tally-attachments/private/entry/file", 404}, {"DELETE", "/tally-attachments/private/entry/file", 404},
			{"POST", "/tally-attachments-extra", 409},
		} {
			req := httptest.NewRequest(tc.method, "/v1/vaults/"+v+tc.suffix, nil)
			req.Header.Set("Authorization", "Bearer "+f.token)
			req.Header.Set("X-Kaata-Rial-Toman", "1")
			gate := auth.RequireSession(testJWTSecret)(NewHandler(f.svc).RialGate(http.NotFoundHandler()))
			rr := httptest.NewRecorder()
			gate.ServeHTTP(rr, req)
			if rr.Code != 426 {
				t.Errorf("old phone %s: %d", tc.suffix, rr.Code)
			}
			req.Header.Set("X-Kaata-Rial-Phone", "2")
			req.Header.Set("X-Kaata-Book-Version", "1")
			rr = httptest.NewRecorder()
			gate.ServeHTTP(rr, req)
			if rr.Code != tc.want {
				t.Errorf("version gate %s %s: %d", tc.method, tc.suffix, rr.Code)
			}
		}
		return
	}
	if err := generateSnapshotForVault(ctx, f.pool, snapshotCandidate{vaultID: v}); err != nil {
		t.Fatal(err)
	}
	captureRialPhone(t, f, "initial")
	p := preview(false)
	if len(p.Blocks) > 0 || p.Before["collect"] != "12500" || p.After["expected/2026-11-01"] != "13300" {
		t.Fatalf("preview %+v", p)
	}
	a, b := sign(p), sign(p)
	// Two independent confirmations from the same owner race. Lose the reply
	// for the winner and retry exactly, as after a dropped connection.
	second := make(chan error, 1)
	go func() {
		_, err := f.svc.rialSwitch(ctx, v, other, uuid.NewString(), "IRR", false, 270, &a)
		second <- err
	}()
	done := make(chan error, 1)
	go func() { done <- submit(a, false) }()
	eb, ea := submit(b, false), <-done
	if err := <-second; !errors.Is(err, errRialDenied) {
		t.Fatal("editor admitted", err)
	}
	if ea != nil {
		ea, eb = eb, ea
		a = b
	}
	if ea != nil || !errors.Is(eb, errRialConflict) {
		t.Fatalf("race: %v %v", ea, eb)
	}
	if err := submit(a, false); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.rialSwitch(ctx, v, uuid.NewString(), f.deviceID, "IRR", false, 270, &a); !errors.Is(err, ErrNotMember) {
		t.Fatal("unauthorized", err)
	}
	snap, err := f.svc.LatestSnapshot(ctx, v)
	if err != nil {
		t.Fatal(err)
	}
	converted, err := f.svc.WebLedger(ctx, f.accountID, f.deviceID, v)
	if err != nil || len(converted.People) != 1 || converted.People[0].CustomerNumber != privateNumber ||
		len(snap.CustomerNumberEvents) != 1 || snap.CustomerNumberEvents[0].EventID != number.EventID {
		t.Fatalf("customer number lost in Toman ledger or restore: %v %+v", err, converted)
	}
	if snap.Rial == nil || snap.Rial.Periods[settled.EventID] != "IRT" || len(snap.Entries) != 2 {
		t.Fatalf("bad snapshot %+v", snap)
	}
	for _, e := range snap.Entries {
		if e.ID == *entry.TargetID && (e.Currency != "IRT" || e.AmountAFN.String() != "12.50") || e.ID == *removed.TargetID && (e.Currency != "IRR" || e.AmountAFN.String() != "1.23") {
			t.Fatal("snapshot amounts")
		}
	}
	var ok bool
	if err := f.pool.QueryRow(ctx, `SELECT
 (SELECT bill->'items'->0->>'unit_minor'='70' AND amount_minor=130 FROM book_transactions WHERE vault_id=$1) AND
 (SELECT data->>'counted_minor'='1330' AND id LIKE 'IRT-%' FROM cashbook_records WHERE vault_id=$1) AND
 (SELECT data->'sizes'->0->>'price_minor'='2' AND data->>'cost_minor'='30' FROM inventory_records WHERE vault_id=$1) AND
 (SELECT data->>'commission_minor'='2' FROM book_hawalas WHERE vault_id=$1) AND
 (SELECT currency='IRT' AND max_collect_minor=9000 FROM customer_credit_limits WHERE vault_id=$1) AND
 (SELECT groups->0->'conditions'->0->>'threshold_minor'='120' FROM customer_credit_alerts WHERE vault_id=$1)`, v).Scan(&ok); err != nil || !ok {
		t.Fatal("separate records", err)
	}
	h := NewHandler(f.svc)
	for _, path := range []string{"/v1/sync/pull?vault_id=" + v, "/v1/vaults/" + v + "/inventory", "/v1/sync/snapshot?vault_id=" + v} {
		req := httptest.NewRequest("GET", path, nil)
		req.Header.Set("Authorization", "Bearer "+f.token)
		rr := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(h.RialGate(http.NotFoundHandler())).ServeHTTP(rr, req)
		if rr.Code != 426 {
			t.Fatal(path, rr.Code)
		}
	}
	for _, tc := range []struct {
		body, version string
		status        int
	}{
		{v, "", 409},
		{v, "1", 409},
		{uuid.NewString(), "", 400},
	} {
		req := httptest.NewRequest("POST", "/v1/sync/push?vault_id="+v, bytes.NewBufferString(`{"vault_id":"`+tc.body+`"}`))
		req.Header.Set("Authorization", "Bearer "+f.token)
		req.Header.Set("X-Kaata-Rial-Toman", "1")
		req.Header.Set("X-Kaata-Book-Version", tc.version)
		rr := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(h.RialGate(http.NotFoundHandler())).ServeHTTP(rr, req)
		if rr.Code != tc.status {
			t.Fatal("stale or ambiguous write", rr.Code)
		}
	}
	// Exercise the real write path twice. Roll back the test marks so that
	// the intervening writes do not consume the right to undo the switch.
	checkMark := func(unit string, amount int64) {
		t.Helper()
		tx, err := f.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		in := cashbookInput{cashbookData: cashbookData{cashMark: &cashMark{Direction: "out", Currency: unit, AmountMinor: amount, OccurredAt: 1712345678000}}}
		for _, cash := range []bool{true, false} {
			in.MutationID = uuid.NewString()
			in.Cash = cash
			row, wrote, err := saveCashbook(ctx, tx, v, f.accountID, "private", *entry.TargetID, in)
			if err != nil || !wrote || row.Cash != cash {
				t.Fatalf("%s cash %t: %+v %v", unit, cash, row, err)
			}
			in.BaseRevision = row.Revision
		}
	}
	captureRialPhone(t, f, "switched")
	checkMark("IRT", 1250)
	u := preview(true)
	if !u.CanUndo || len(u.Blocks) > 0 {
		t.Fatalf("undo %+v", u)
	}
	if err := submit(sign(u), true); err != nil {
		t.Fatal(err)
	}
	restored, err := LoadVaultProjection(ctx, f.pool, v)
	if err != nil || restored.Entries[*entry.TargetID].Currency != "IRR" || restored.Entries[*entry.TargetID].AmountAFN.String() != "125.00" {
		t.Fatal(err, restored)
	}
	captureRialPhone(t, f, "undo")
	checkMark("IRR", 12500)
	next := preview(false)
	payload, _ := json.Marshal(sign(next))
	for _, lost := range []bool{true, false} {
		req := httptest.NewRequest("POST", "/v1/sync/rial-toman?vault_id="+v+"&from=IRR&offset=270", bytes.NewReader(payload))
		req.Header.Set("Authorization", "Bearer "+f.token)
		req.Header.Set("X-Kaata-Rial-Toman", "1")
		rr := httptest.NewRecorder()
		var writer http.ResponseWriter = rr
		if lost {
			writer = lostRialReply{rr}
		}
		auth.RequireSession(testJWTSecret)(h.RialGate(http.HandlerFunc(h.RialToman))).ServeHTTP(writer, req)
		if rr.Code != 200 || (!lost && rr.Body.Len() == 0) {
			t.Fatal("lost response", rr.Code, rr.Body.String())
		}
	}
	captureRialPhone(t, f, "again")
	newer := creditEntry(f.m1Fixture, rel, "debt", "1")
	newer.Payload = json.RawMessage(`{"currency":"IRT","entry_id":"` + *newer.TargetID + `","relationship_id":"` + rel + `","type":"debt","amount_afn":1,"occurred_at_ms":1234}`)
	requireAccepted(t, f.push(t, newer), 1)
	if preview(false).CanUndo {
		t.Fatal("undo would lose intervening posting")
	}
	back, err := f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, "IRT", false, 270, nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := back.(*rialPreview)
	if len(bp.Blocks) > 0 {
		t.Fatal(bp.Blocks)
	}
	reverse := sign(bp)
	if _, err = f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, "IRT", false, 270, &reverse); err != nil {
		t.Fatal(err)
	}
	captureRialPhone(t, f, "reverse")
	view, err := f.svc.WebLedger(ctx, f.accountID, f.deviceID, v)
	if err != nil || len(view.Entries) != 3 || view.DefaultEntryCurrency != "IRR" || view.Entries[0].Currency != "IRR" || view.Entries[1].Currency != "IRR" {
		t.Fatal("reverse", err, view)
	}
	restored, err = LoadVaultProjection(ctx, f.pool, v)
	if err != nil || restored.Entries[*newer.TargetID].AmountAFN.String() != "10.00" {
		t.Fatal("intervening entry", err)
	}
	exec(`WITH phone AS (INSERT INTO installs(install_id,account_id,platform)
 SELECT gen_random_uuid(),owner_account_id,'android' FROM vaults WHERE vault_id=$1 RETURNING install_id,account_id)
 INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub) SELECT install_id,account_id,'google','active' FROM phone`)
	if blocks := preview(false).Blocks; len(blocks) == 0 || blocks[0].Reason != "phone" {
		t.Fatal(blocks)
	}
	seedSettlementInvitation(t, f.m1Fixture, rel, "AFN")
	if blocks := preview(false).Blocks; len(blocks) != 1 || blocks[0].Reason != "phone" {
		t.Fatal("unrelated AFN period", blocks)
	}
	exec(`INSERT INTO tab_groups(id,recording_mode,invite_token_hash,request_hash,a_vault_id,a_relationship_id)
	 VALUES(gen_random_uuid(),'review',gen_random_uuid()::text,'request',$1,gen_random_uuid())`)
	if blocks := preview(false).Blocks; len(blocks) != 1 {
		t.Fatal("unaffected group", blocks)
	}
	exec("UPDATE tab_groups SET a_relationship_id=$2 WHERE a_vault_id=$1", rel)
	if blocks := preview(false).Blocks; len(blocks) != 2 || blocks[1].Reason != "shared" {
		t.Fatal("affected group", blocks)
	}
	exec("UPDATE tab_groups SET closed_at=now(),closed_by='a' WHERE a_vault_id=$1")
	if blocks := preview(false).Blocks; len(blocks) != 1 {
		t.Fatal("closed unrelated group", blocks)
	}
	seedSettlementInvitation(t, f.m1Fixture, rel, "IRT")
	blocked := preview(false)
	if len(blocked.Blocks) < 2 || blocked.Blocks[1].Reason != "shared" || blocked.Names[rel] != "Customer" {
		t.Fatal("closed shared period", blocked)
	}
	memberView, err := f.svc.rialSwitch(ctx, v, other, uuid.NewString(), "IRR", false, 270, nil)
	if err != nil {
		t.Fatal(err)
	}
	member := memberView.(*rialPreview)
	if len(member.Blocks) != 3 || member.Blocks[2].Reason != "shared" || member.Names[rel] != "Customer" ||
		len(member.Names) != 1 || member.Records != 0 || member.Before["expected/2026-11-01"] != "" {
		t.Fatal("member should see the shared customer, without private stores", member)
	}
}

func TestRialAddedAgain(t *testing.T) {
	f := newWebUsageFixture(t)
	ctx, v := t.Context(), f.vaultID
	if _, err := f.pool.Exec(ctx, "UPDATE vaults SET currency='IRR',default_entry_currency='IRR' WHERE vault_id=$1", v); err != nil {
		t.Fatal(err)
	}
	rel := seedCreditContact(t, f.m1Fixture)
	post := func() {
		ev := creditEntry(f.m1Fixture, rel, "debt", "25")
		ev.Payload = json.RawMessage(`{"currency":"IRR","entry_id":"` + *ev.TargetID + `","relationship_id":"` + rel + `","type":"debt","amount_afn":25,"occurred_at_ms":1234}`)
		requireAccepted(t, f.push(t, f.signed(t, ev, f.key)), 1)
	}
	change := func(from, want string, undo bool) {
		t.Helper()
		var cursor int64
		if err := f.pool.QueryRow(ctx, "SELECT MAX(server_seq) FROM events WHERE vault_id=$1", v).Scan(&cursor); err != nil {
			t.Fatal(err)
		}
		if err := f.svc.observeRialPhone(ctx, v, f.accountID, f.deviceID, cursor, false); err != nil {
			t.Fatal(err)
		}
		result, err := f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, from, undo, 270, nil)
		if err != nil {
			t.Fatal(err)
		}
		p := result.(*rialPreview)
		if len(p.Blocks) != 0 || p.Before["collect"] != want || p.After["collect"] != want || p.Change.From != from {
			t.Fatalf("wrong totals or direction: %+v", p)
		}
		ev := f.event(nil)
		ev.HLC.PhysicalMS += 1000
		ev.HLC.Logical = p.Version + 1
		ev.EventType, ev.TargetID = rialEvent, &v
		ev.Payload, _ = json.Marshal(p.Change)
		ev = f.signed(t, ev, f.key)
		if _, err = f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, from, undo, 270, &ev); err != nil {
			t.Fatal(err)
		}
	}
	post()
	change("IRR", "2500", false)
	settings := f.event(nil)
	settings.EventType, settings.TargetID = EventVaultSettingSet, &v
	settings.Payload = json.RawMessage(`{"key":"enabled_currencies","value":"[\"IRT\",\"IRR\"]"}`)
	requireAccepted(t, f.push(t, f.signed(t, settings, f.key)), 1)
	// The next tally and switch come from an active Android install.
	if _, err := f.pool.Exec(ctx, "UPDATE installs SET platform='android',app_version=$2 WHERE install_id=$1", f.deviceID, minimumRialPhone); err != nil {
		t.Fatal(err)
	}
	post()
	change("IRR", "5000", false)
	change("IRT", "5000", true)
	mixed, err := f.svc.WebLedger(ctx, f.accountID, f.deviceID, v)
	if err != nil || len(mixed.Entries) != 2 || mixed.Entries[0].Currency == mixed.Entries[1].Currency {
		t.Fatal("undo did not restore the split", err)
	}
	change("IRT", "5000", false)
}

func TestRialReadinessNeverWithholdsPull(t *testing.T) {
	f := newWebUsageFixture(t)
	h := NewHandler(f.svc)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE installs SET platform='android' WHERE install_id=$1", f.deviceID)
	check := func(want int) {
		t.Helper()
		req := httptest.NewRequest("GET", "/v1/sync/pull?vault_id="+f.vaultID+"&rial_pending=0", nil)
		req.Header.Set("Authorization", "Bearer "+f.token)
		req.Header.Set("X-Kaata-Rial-Phone", "2")
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Rial-Toman", "1")
		rr := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(h.RialGate(http.HandlerFunc(h.Pull))).ServeHTTP(rr, req)
		if rr.Code != 200 {
			t.Errorf("pull status %d", rr.Code)
		}
		var count int
		if err := f.pool.QueryRow(t.Context(), "SELECT count(*) FROM rial_phone_sync WHERE vault_id=$1", f.vaultID).Scan(&count); err != nil || count != want {
			t.Errorf("observations %d, want %d: %v", count, want, err)
		}
	}
	check(0)
	// The first Rial tally. The answer from before stays until somebody asks for the change.
	rel := seedCreditContact(t, f.m1Fixture)
	ev := creditEntry(f.m1Fixture, rel, "debt", "25")
	ev.Payload = json.RawMessage(`{"currency":"IRR","entry_id":"` + *ev.TargetID + `","relationship_id":"` + rel + `","type":"debt","amount_afn":25,"occurred_at_ms":1234}`)
	requireAccepted(t, f.push(t, f.signed(t, ev, f.key)), 1)
	check(0)
	if _, err := f.svc.rialSwitch(t.Context(), f.vaultID, f.accountID, f.deviceID, "IRR", false, 270, nil); err != nil {
		t.Fatal(err)
	}
	check(1)
	exec("DELETE FROM rial_phone_sync WHERE vault_id=$1", f.vaultID)
	exec("UPDATE vaults SET currency='IRT' WHERE vault_id=$1", f.vaultID)
	f.svc.rialUses.Purge()
	check(1)
	exec("DELETE FROM rial_phone_sync WHERE vault_id=$1", f.vaultID)
	exec("ALTER TABLE rial_phone_sync ADD CONSTRAINT fixture_no_write CHECK(false) NOT VALID")
	defer exec("ALTER TABLE rial_phone_sync DROP CONSTRAINT fixture_no_write")
	check(0)
}

// The token is a hash over every record. A private amount could be guessed from it.
func TestRialPlanTokenIsForTheOwner(t *testing.T) {
	f := newM2Fixture(t)
	helper := f.seedAccount(t, "rial-helper@example.test")
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access,can_access_transactions)
 VALUES($1,$2,'editor',$3,NOW(),'hidden',true)`, f.vaultID, helper, f.ownerAcct); err != nil {
		t.Fatal(err)
	}
	in := billSale()
	in.Currency, in.Bill.PaidMinor, in.Bill.Items[0].UnitCostMinor = "IRR", in.AmountMinor, newCost(2)
	if _, err := f.svc.bookTransactions(t.Context(), f.vaultID, f.ownerAcct, f.anchorDeviceID, uuid.NewString(), 0, &in); err != nil {
		t.Fatal(err)
	}
	for account, owner := range map[string]bool{f.ownerAcct: true, helper: false} {
		plan, err := f.svc.rialSwitch(t.Context(), f.vaultID, account, f.anchorDeviceID, "IRR", false, 270, nil)
		if err != nil {
			t.Fatal(err)
		}
		if token := plan.(*rialPreview).Change.Token; (token != "") != owner {
			t.Fatalf("owner %v received the token %q", owner, token)
		}
	}
}
