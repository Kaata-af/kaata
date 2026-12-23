package sync

import (
	"bytes"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func transferEvents(t *testing.T, f *m2Fixture, actor, from, to string) []PushEvent {
	t.Helper()
	id, date := uuid.NewString(), f.nextPMS()
	events := make([]PushEvent, 0, 2)
	for i, relationship := range []string{from, to} {
		entry := uuid.NewString()
		ev := f.membershipEvent(EventEntryCreated, f.anchorDeviceID, actor, entry, map[string]any{
			"entry_id": entry, "relationship_id": relationship, "type": []string{"debt", "payment"}[i],
			"amount_afn": 123.45, "currency": "AFN", "note": "حواله",
			"occurred_at_ms": date - 1000, "recorded_at_ms": date,
			"transfer_id": id, "transfer_side": []string{"from", "to"}[i],
		})
		ev.RelationshipID = &relationship
		f.signEvent(t, &ev, f.anchorPriv)
		events = append(events, ev)
	}
	return events
}

func changeTransfer(t *testing.T, f *m2Fixture, ev *PushEvent, fields map[string]any) {
	t.Helper()
	var payload map[string]any
	if err := json.Unmarshal(ev.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	for key, value := range fields {
		payload[key] = value
	}
	ev.Payload, _ = json.Marshal(payload)
	f.signEvent(t, ev, f.anchorPriv)
}

func TestTransferValidation(t *testing.T) {
	_, private, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	f := &m2Fixture{vaultID: uuid.NewString(), anchorDeviceID: uuid.NewString(), ownerAcct: uuid.NewString(), anchorPriv: private, pms: 10000}
	from, to := uuid.NewString(), uuid.NewString()
	for name, fields := range map[string]map[string]any{
		"amount mismatch": {"amount_afn": 123}, "negative": {"currency": "USD", "amount_afn": -5},
		"quoted": {"amount_afn": "123.45"}, "sub-cent": {"currency": "USD", "amount_afn": 1.001},
		"overflow": {"currency": "USD", "amount_afn": 10000000000}, "missing currency": {"currency": ""},
		"direction": {"type": "debt"}, "duplicate side": {"type": "debt", "transfer_side": "from"},
		"missing transfer": {"transfer_id": nil}, "mismatched transfer": {"transfer_id": uuid.NewString()},
		"date": {"occurred_at_ms": 5}, "recorded": {"recorded_at_ms": 6}, "backfill": {"backfill_synthetic": true},
		"wrong id": {"entry_id": uuid.NewString()}, "wrong contact": {"relationship_id": from},
	} {
		t.Run(name, func(t *testing.T) {
			in := PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, Events: transferEvents(t, f, f.ownerAcct, from, to)}
			if _, ok := decodeTransfer(in); !ok {
				t.Fatal("valid pair refused")
			}
			changeTransfer(t, f, &in.Events[1], fields)
			if _, ok := decodeTransfer(in); ok {
				t.Fatal("invalid pair accepted")
			}
		})
	}
	in := PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, Events: transferEvents(t, f, f.ownerAcct, from, from)}
	if _, ok := decodeTransfer(in); ok {
		t.Fatal("same account")
	}
	in.Events = transferEvents(t, f, f.ownerAcct, from, to)
	in.Events[0].EventSigB64 = in.Events[1].EventSigB64
	if _, ok := decodeTransfer(in); ok {
		t.Fatal("invalid signature")
	}
}

func TestCustomerBalanceExchange(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	account := *people[0].RelationshipID
	entry, date := uuid.NewString(), f.nextPMS()
	debt := f.membershipEvent(EventEntryCreated, f.anchorDeviceID, f.ownerAcct, entry, map[string]any{
		"entry_id": entry, "relationship_id": account, "type": "debt", "amount_afn": 200,
		"currency": "USD", "occurred_at_ms": date, "recorded_at_ms": date,
	})
	debt.RelationshipID = &account
	f.signEvent(t, &debt, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, debt), 1)
	makeExchange := func() PushInput {
		pair := transferEvents(t, f, f.ownerAcct, account, account)
		changeTransfer(t, f, &pair[0], map[string]any{"balance_exchange": "destination", "amount_afn": 6500})
		changeTransfer(t, f, &pair[1], map[string]any{"balance_exchange": "source", "currency": "USD", "amount_afn": 200})
		return PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, DeviceID: f.anchorDeviceID, Transfer: true, Events: pair}
	}
	bad := makeExchange()
	changeTransfer(t, f, &bad.Events[0], map[string]any{"currency": "USD"})
	requirePairRejected(t, f, bad, rejectInvalidTransfer, 3)
	good := makeExchange()
	body, err := json.Marshal(pushRequest{VaultID: good.VaultID, DeviceID: good.DeviceID, Events: good.Events})
	if err != nil {
		t.Fatal(err)
	}
	token, err := auth.SignSession(testJWTSecret, good.AccountID, good.DeviceID, "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	post := func(supportsExchange bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/v1/sync/balance-exchange", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Currencies", "1")
		if supportsExchange {
			req.Header.Set(balanceExchangeHeader, "1")
		}
		out := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(http.HandlerFunc(NewHandler(f.svc).PushBalanceExchange)).ServeHTTP(out, req)
		return out
	}
	if out := post(false); out.Code != http.StatusUpgradeRequired {
		t.Fatalf("unversioned exchange request returned %d %s", out.Code, out.Body.String())
	}
	out := post(true)
	var posted PushResponse
	if out.Code != http.StatusOK || json.Unmarshal(out.Body.Bytes(), &posted) != nil {
		t.Fatalf("exchange returned %d %s", out.Code, out.Body.String())
	}
	requireAccepted(t, &posted, 2)
	retry, err := f.svc.PushEvents(t.Context(), good)
	if err != nil || len(retry.Duplicates) != 2 {
		t.Fatalf("exchange retry %+v %v", retry, err)
	}
	requirePairRejected(t, f, makeExchange(), rejectTransferConflict, 5)
	tx, err := f.pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	for code, want := range map[string]int64{"USD": 0, "AFN": 650000} {
		balance, err := CreditBalance(t.Context(), tx, f.vaultID, account, code)
		if err != nil || balance != want {
			t.Fatalf("%s balance %d, want %d, error %v", code, balance, want, err)
		}
	}
	legacy := httptest.NewRequest(http.MethodGet, "/v1/sync/pull", nil)
	legacy.Header.Set("X-Kaata-Currencies", "1")
	legacy.Header.Set("X-Kaata-Tab-Group", "1")
	response := httptest.NewRecorder()
	if NewHandler(f.svc).allowCurrencyClient(response, legacy, f.vaultID, f.ownerAcct) || response.Code != http.StatusUpgradeRequired {
		t.Fatalf("old client read accepted: %d", response.Code)
	}
	legacy.Header.Set(balanceExchangeHeader, "1")
	if !NewHandler(f.svc).allowCurrencyClient(httptest.NewRecorder(), legacy, f.vaultID, f.ownerAcct) {
		t.Fatal("current client refused")
	}
}

func transferContacts(t *testing.T, f *m2Fixture, actor string) []PushEvent {
	t.Helper()
	var people []PushEvent
	for _, name := range []string{"Ali", "Farid"} {
		person, relationship := uuid.NewString(), uuid.NewString()
		ev := f.membershipEvent(EventPersonAdded, f.anchorDeviceID, actor, person, map[string]any{
			"user_id": person, "name": name, "relationship_context": "peer", "phone_e164": nil,
		})
		ev.RelationshipID = &relationship
		f.signEvent(t, &ev, f.anchorPriv)
		people = append(people, ev)
	}
	return people
}

func transferInput(t *testing.T, f *m2Fixture) PushInput {
	t.Helper()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	return PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, DeviceID: f.anchorDeviceID, Transfer: true,
		Events: transferEvents(t, f, f.ownerAcct, *people[0].RelationshipID, *people[1].RelationshipID)}
}

func requirePairRejected(t *testing.T, f *m2Fixture, in PushInput, reason string, seq int64) {
	t.Helper()
	got, err := f.svc.PushEvents(t.Context(), in)
	if err != nil || len(got.Rejected) != 2 || len(got.Accepted)+len(got.Duplicates) != 0 || got.VaultServerSeqHigh != seq {
		t.Fatalf("expected both rejected at %d for %s, got %+v %v", seq, reason, got, err)
	}
	for _, ev := range in.Events {
		if rejectedReason(got, ev.EventID) != reason {
			t.Fatalf("expected %s for %s, got %+v", reason, ev.EventID, got)
		}
	}
}

func TestTransferHTTPAndReadModels(t *testing.T) {
	f := newM2Fixture(t)
	in := transferInput(t, f)
	changeTransfer(t, f, &in.Events[1], map[string]any{"currency": "USD", "amount_afn": 1.75})
	handler := auth.RequireSession(testJWTSecret)(http.HandlerFunc(NewHandler(f.svc).PushTransfer))
	call := func(events []PushEvent, status int) PushResponse {
		t.Helper()
		raw, _ := json.Marshal(pushRequest{VaultID: in.VaultID, DeviceID: in.DeviceID, Events: events})
		token, err := auth.SignSession(testJWTSecret, in.AccountID, in.DeviceID, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest("POST", "/v1/sync/transfer", bytes.NewReader(raw))
		request.Header.Set("Authorization", "Bearer "+token)
		request.Header.Set("X-Kaata-Currencies", "1")
		request.Header.Set("X-Kaata-Tab-Group", "1")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, request)
		var got PushResponse
		if rec.Code != status || (status == 200 && json.Unmarshal(rec.Body.Bytes(), &got) != nil) {
			t.Fatalf("transfer HTTP %d: %s", rec.Code, rec.Body.String())
		}
		return got
	}
	call(in.Events[:1], 400)
	for _, ev := range in.Events {
		requireRejectedReason(t, f.pushAs(t, in.AccountID, ev), ev.EventID, rejectTransferRequired)
	}
	got := call(in.Events, 200)
	requireAccepted(t, &got, 2)
	if retry := call([]PushEvent{in.Events[1], in.Events[0]}, 200); len(retry.Duplicates) != 2 || retry.VaultServerSeqHigh != 4 {
		t.Fatalf("retry %+v", retry)
	}
	if dup := f.pushAs(t, in.AccountID, in.Events[0]); len(dup.Duplicates) != 1 {
		t.Fatalf("ordinary replay %+v", dup)
	}
	for _, typ := range []string{EventEntryCreated, EventEntryAmended, EventEntryDeleted} {
		ev := f.membershipEvent(typ, f.anchorDeviceID, f.ownerAcct, *in.Events[0].TargetID, map[string]any{"changes": map[string]any{"amount_afn": 5}})
		ev.RelationshipID = in.Events[0].RelationshipID
		requireRejectedReason(t, f.pushAs(t, in.AccountID, ev), ev.EventID, rejectTransferEdit)
	}
	page := PullInput{AccountID: f.ownerAcct, VaultID: f.vaultID, Limit: 3}
	first, err := f.svc.PullEvents(t.Context(), page)
	if err != nil || !first.HasMore || len(first.Events) != 2 || first.NextAfterServerSeq != 2 {
		t.Fatalf("boundary page %+v %v", first, err)
	}
	page.AfterServerSeq, page.Limit = first.NextAfterServerSeq, 1
	second, err := f.svc.PullEvents(t.Context(), page)
	if err != nil || len(second.Events) != 2 || second.NextAfterServerSeq != 4 {
		t.Fatalf("single-row pagination %+v %v", second, err)
	}
	view, err := f.svc.WebLedger(t.Context(), f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.Entries) != 2 {
		t.Fatalf("web read %+v %v", view, err)
	}
	for _, entry := range view.Entries {
		if !entry.ReadOnly || entry.TransferID == "" || entry.TransferSide == "" {
			t.Fatalf("transfer lost on web: %+v", entry)
		}
	}
	tx, err := f.pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	projection, err := LoadVaultProjection(t.Context(), tx, f.vaultID)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range projectEntries(projection.Entries) {
		want := map[string]int64{"from": 12345, "to": -175}[e.TransferSide]
		balance, err := CreditBalance(t.Context(), tx, f.vaultID, e.RelationshipID, e.Currency)
		if err != nil || want == 0 || balance != want || e.TransferID == "" {
			t.Fatalf("wrong snapshot or balance %+v %d %v", e, balance, err)
		}
	}
	_ = tx.Rollback(t.Context())
	in.Events[0].EventID = uuid.NewString()
	f.signEvent(t, &in.Events[0], f.anchorPriv)
	requirePairRejected(t, f, in, rejectTransferConflict, 4)
}

func TestTransferMetalCurrencyRequiresGold(t *testing.T) {
	f := newM2Fixture(t)
	in := transferInput(t, f)
	for i, currency := range []string{"AUM", "AGM"} {
		original := in.Events[i]
		changeTransfer(t, f, &in.Events[i], map[string]any{"currency": currency})
		requirePairRejected(t, f, in, "pro_required", 2)
		in.Events[i] = original
	}
	changeTransfer(t, f, &in.Events[0], map[string]any{"currency": "AUM"})
	setGold(t, f, f.ownerAcct, true)
	got, err := f.svc.PushEvents(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	requireAccepted(t, got, 2)
	setGold(t, f, f.ownerAcct, false)
	retry, err := f.svc.PushEvents(t.Context(), in)
	if err != nil || len(retry.Duplicates) != 2 || retry.VaultServerSeqHigh != 4 {
		t.Fatalf("retry after expiry %+v %v", retry, err)
	}
}

func TestTransferSecondLegRollback(t *testing.T) {
	f := newM2Fixture(t)
	in := transferInput(t, f)
	seq := int64(1)
	in.Events[0].AuthorSeq, in.Events[1].AuthorSeq = &seq, &seq
	requirePairRejected(t, f, in, "seq_conflict", 2)
	in.Events[1].AuthorSeq = nil
	if _, err := f.pool.Exec(t.Context(), `UPDATE vault_members SET role='clerk' WHERE vault_id=$1`, in.VaultID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO customer_credit_limits(vault_id,relationship_id,max_pay_minor,mode,updated_at_ms)
		VALUES ($1,$2,0,'clerk_block',1)`, in.VaultID, *in.Events[1].RelationshipID); err != nil {
		t.Fatal(err)
	}
	requirePairRejected(t, f, in, "credit_limit_exceeded", 2)
	if _, err := f.pool.Exec(t.Context(), `DELETE FROM customer_credit_limits WHERE vault_id=$1`, in.VaultID); err != nil {
		t.Fatal(err)
	}
	requirePairRejected(t, f, in, "credit_limit_exceeded", 2)
	var rows, refusals, reported int
	err := f.pool.QueryRow(t.Context(), `SELECT (SELECT COUNT(*) FROM events WHERE vault_id=$1 AND event_type='entry_created'),
		COUNT(*),COUNT(relationship_id) FROM customer_credit_event_refusals WHERE vault_id=$1`, in.VaultID).Scan(&rows, &refusals, &reported)
	if err != nil || rows != 0 || refusals != 2 || reported != 1 {
		t.Fatalf("partial or unreported refusal: %d %d %d %v", rows, refusals, reported, err)
	}
}

func TestTransferConcurrentRetriesAndArchiving(t *testing.T) {
	f := newM2Fixture(t)
	in := transferInput(t, f)
	type result struct {
		response *PushResponse
		err      error
	}
	done := make(chan result, 2)
	for range 2 {
		go func() {
			res, err := f.svc.PushEvents(t.Context(), in)
			done <- result{res, err}
		}()
	}
	accepted, duplicates := 0, 0
	for range 2 {
		got := <-done
		if got.err != nil || got.response.VaultServerSeqHigh != 4 || len(got.response.Rejected) != 0 {
			t.Fatalf("concurrent retry %+v %v", got.response, got.err)
		}
		accepted += len(got.response.Accepted)
		duplicates += len(got.response.Duplicates)
	}
	if accepted != 2 || duplicates != 2 {
		t.Fatalf("accepted %d, duplicated %d", accepted, duplicates)
	}
	view, err := f.svc.WebLedger(t.Context(), f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.People) != 2 {
		t.Fatalf("read contacts %+v %v", view, err)
	}
	person := view.People[0]
	archive := f.membershipEvent(EventPersonArchived, in.DeviceID, f.ownerAcct, person.UserID, map[string]any{})
	archive.RelationshipID = &person.RelationshipID
	requireAccepted(t, f.pushAs(t, f.ownerAcct, archive), 1)
	got, err := f.svc.PushEvents(t.Context(), in)
	if err != nil || len(got.Duplicates) != 2 || got.VaultServerSeqHigh != 5 {
		t.Fatalf("archive broke idempotency %+v %v", got, err)
	}
	in.Events = transferEvents(t, f, f.ownerAcct, *in.Events[0].RelationshipID, *in.Events[1].RelationshipID)
	requirePairRejected(t, f, in, rejectTransferPrivate, 5)
}

func TestTransferRequiresPrivateActiveContactsAndFullVisibility(t *testing.T) {
	f := newM2Fixture(t)
	in := transferInput(t, f)
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	wrong := in
	wrong.Events = transferEvents(t, f, f.ownerAcct, *in.Events[0].RelationshipID, uuid.NewString())
	requirePairRejected(t, f, wrong, rejectTransferPending, 2)
	run(`UPDATE vault_members SET role='viewer' WHERE vault_id=$1`, in.VaultID)
	requirePairRejected(t, f, in, "insufficient_role", 2)
	role := uuid.NewString()
	run(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,hide_totals) VALUES($1,$2,'Private clerk','clerk',ARRAY['entry.create'],true)`, role, in.VaultID)
	run(`UPDATE vault_members SET role='clerk' WHERE vault_id=$1`, in.VaultID)
	run(`UPDATE vault_members SET custom_role_id=$2 WHERE vault_id=$1`, in.VaultID, role)
	if _, err := f.svc.PushEvents(t.Context(), in); !errors.Is(err, ErrVisibilityRestricted) {
		t.Fatalf("hidden totals: %v", err)
	}
	run(`UPDATE vault_members SET role='owner',custom_role_id=NULL WHERE vault_id=$1`, in.VaultID)
	tab := uuid.NewString()
	run(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	run(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
		VALUES($1,'a',$2,$3,$4,$5,NOW(),0,nextval('tab_party_history_order_seq'))`, tab, uuid.NewString(), f.ownerAcct, in.VaultID, *in.Events[1].RelationshipID)
	requirePairRejected(t, f, in, rejectTransferPrivate, 2)
	run(`UPDATE tabs SET closed_at=NOW(),closed_by='a' WHERE id=$1`, tab)
	run(`UPDATE tab_parties SET linked_at_ms=$2 WHERE tab_id=$1`, tab, f.pms)
	requirePairRejected(t, f, in, rejectTransferPrivate, 2)
	in.Events = transferEvents(t, f, f.ownerAcct, *in.Events[0].RelationshipID, *in.Events[1].RelationshipID)
	got, err := f.svc.PushEvents(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	requireAccepted(t, got, 2)
	view, err := f.svc.WebLedger(t.Context(), f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.SharedPrivateEntries) != 1 || view.SharedPrivateEntries[0].TransferSide != "to" || !view.SharedPrivateEntries[0].ReadOnly {
		t.Fatalf("closed-link transfer missing %+v %v", view, err)
	}
}

func TestTransferRejectsSameCustomerAndReusedTargets(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	alias := people[0]
	otherRelationship := uuid.NewString()
	alias.EventID, alias.RelationshipID = uuid.NewString(), &otherRelationship
	alias.HLC.PhysicalMS = f.nextPMS()
	f.signEvent(t, &alias, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people[0], people[1], alias), 3)
	in := PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, DeviceID: f.anchorDeviceID, Transfer: true,
		Events: transferEvents(t, f, f.ownerAcct, *people[0].RelationshipID, *alias.RelationshipID)}
	requirePairRejected(t, f, in, rejectInvalidTransfer, 3)

	in.Events = transferEvents(t, f, f.ownerAcct, *people[0].RelationshipID, *people[1].RelationshipID)
	// An orphan deletion already in the log would erase just the second leg
	// on a clock-ordered replay even though the current projection is empty.
	deletion := f.membershipEvent(EventEntryDeleted, f.anchorDeviceID, f.ownerAcct, *in.Events[1].TargetID, map[string]any{})
	deletion.RelationshipID = people[1].RelationshipID
	requireAccepted(t, f.pushAs(t, f.ownerAcct, deletion), 1)
	requirePairRejected(t, f, in, rejectTransferConflict, 4)
}

func TestTransferBeforeSignIn(t *testing.T) {
	f := newM2Fixture(t)
	contacts := transferContacts(t, f, "")
	in := PushInput{Transfer: true, VaultID: f.vaultID, AccountID: f.ownerAcct, DeviceID: f.anchorDeviceID,
		Events: transferEvents(t, f, "", *contacts[0].RelationshipID, *contacts[1].RelationshipID)}
	bind := f.membershipEvent(EventAccountBound, f.anchorDeviceID, f.ownerAcct, uuid.NewString(), nil)
	// This standalone cutoff can arrive before either private contact. A
	// cutoff on a transfer leg would depend on those very contacts.
	bind.Payload, _ = json.Marshal(map[string]any{"account_id": f.ownerAcct, "retroactive_through_event_id": bind.EventID, "from_user_id": *bind.TargetID})
	f.signEvent(t, &bind, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, bind), 1)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, contacts...), 2)
	got, err := f.svc.PushEvents(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	requireAccepted(t, got, 2)
}
