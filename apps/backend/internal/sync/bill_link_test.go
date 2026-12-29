package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func linkedSale(person PushEvent) transactionInput {
	in := billSale()
	in.Bill.CustomerID = *person.TargetID
	in.Bill.RelationshipID = *person.RelationshipID
	in.Bill.EntryID = uuid.NewString()
	return in
}

func billEvent(t *testing.T, f *m2Fixture, in transactionInput, kind, entry string) PushEvent {
	t.Helper()
	fields := map[string]any{"amount_afn": float64(in.AmountMinor-in.Bill.PaidMinor) / 100, "occurred_at_ms": billNoon(in.Date)}
	payload := map[string]any{"bill_balance": true}
	switch kind {
	case EventEntryCreated:
		payload = fields
		payload["entry_id"], payload["relationship_id"], payload["type"] = entry, in.Bill.RelationshipID, "debt"
		payload["bill_balance"], payload["note"], payload["currency"], payload["recorded_at_ms"] = true, "#1234567890", in.Currency, f.nextPMS()
	case EventEntryAmended:
		payload["changes"] = fields
	}
	ev := f.membershipEvent(kind, f.anchorDeviceID, f.ownerAcct, entry, payload)
	ev.EventID = in.MutationID
	ev.RelationshipID = &in.Bill.RelationshipID
	f.signEvent(t, &ev, f.anchorPriv)
	return ev
}

func putBill(t *testing.T, f *m2Fixture, id string, in transactionInput, ev *PushEvent, status int, code string) bookTransaction {
	t.Helper()
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Put("/{vault_id}/transactions/{id}", h.BookTransactions)
	router.Put("/{vault_id}/transactions/{id}/bill", h.LinkedBill)
	path := "/" + f.vaultID + "/transactions/" + id
	var body any = in
	if ev != nil {
		path += "/bill"
		body = map[string]any{"transaction": in, "event": ev}
	}
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	token, err := auth.SignSession(testJWTSecret, f.ownerAcct, f.anchorDeviceID, "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("PUT", path, bytes.NewReader(raw))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Kaata-Currencies", "1")
	req.Header.Set("X-Kaata-Tab-Group", "1")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	var row bookTransaction
	if rec.Code != status || !strings.Contains(rec.Body.String(), code) ||
		status == 200 && (json.Unmarshal(rec.Body.Bytes(), &row) != nil || row.ID != id || row.Revision == 0) {
		t.Fatalf("expected %d %s, got %d: %s", status, code, rec.Code, rec.Body.String())
	}
	return row
}

func assertBillTotals(t *testing.T, f *m2Fixture, rel string, balance int64, revisions, events int) {
	t.Helper()
	ctx := t.Context()
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	got, err := CreditBalance(ctx, tx, f.vaultID, rel, "AFN")
	if err != nil || got != balance {
		t.Fatalf("debt %d, want %d: %v", got, balance, err)
	}
	var rows, posted int
	err = tx.QueryRow(ctx, `SELECT
  (SELECT COUNT(*) FROM book_transactions WHERE vault_id=$1::uuid),
  (SELECT COUNT(*) FROM events WHERE vault_id=$1::uuid AND payload ? 'bill_balance')`, f.vaultID).Scan(&rows, &posted)
	if err != nil || rows != revisions || posted != events {
		t.Fatalf("got %d sale revisions and %d ledger events, expected %d and %d: %v", rows, posted, revisions, events, err)
	}
}

func TestLinkedBillAtomicLifecycle(t *testing.T) {
	f := newM2Fixture(t)
	person := transferContacts(t, f, f.ownerAcct)[0]
	id := uuid.NewString()
	in := linkedSale(person)
	in.Bill.Items[0].UnitCostMinor = newCost(876543210)
	rel, entry := in.Bill.RelationshipID, in.Bill.EntryID
	create := billEvent(t, f, in, EventEntryCreated, entry)
	putBill(t, f, id, in, &create, 404, "customer_missing")
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	requireRejectedReason(t, f.pushAs(t, f.ownerAcct, create), create.EventID, "bill_required")
	putBill(t, f, id, in, nil, 409, "transaction_conflict")
	row := putBill(t, f, id, in, &create, 200, "")
	if retry := putBill(t, f, id, in, &create, 200, ""); retry.Revision != row.Revision || !row.Bill.equal(in.Bill) {
		t.Fatal("retry lost the bill")
	}
	changed := create
	changeTransfer(t, f, &changed, map[string]any{"note": "#DIFFERENT"})
	putBill(t, f, id, in, &changed, 409, "transaction_conflict")
	// A new sign-in means a new signature. The sale is there and stays as it is.
	again := create
	again.HLC.PhysicalMS = f.nextPMS()
	f.signEvent(t, &again, f.anchorPriv)
	putBill(t, f, id, in, &again, 409, fmt.Sprintf(`"saved_revision":%d`, row.Revision))
	assertBillTotals(t, f, rel, 19, 1, 1)
	view, err := f.svc.WebLedger(t.Context(), f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.Entries) != 1 || !view.Entries[0].ReadOnly || !view.Entries[0].BillBalance {
		t.Fatalf("missing protected web entry: %+v %v", view, err)
	}
	tx, err := f.pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	p, err := LoadVaultProjection(t.Context(), tx, f.vaultID)
	if err != nil {
		t.Fatal(err)
	}
	entries := projectEntries(p.Entries)
	for _, public := range []any{view.Entries, entries, create.Payload} {
		raw, err := json.Marshal(public)
		if err != nil || bytes.Contains(raw, []byte("unit_cost_minor")) || bytes.Contains(raw, []byte("876543210")) {
			t.Fatal("private cost reached the customer ledger")
		}
	}
	if len(entries) != 1 || !entries[0].BillBalance {
		t.Fatal("missing snapshot marker")
	}
	mark := &cashMark{Currency: in.Currency, Direction: "out", AmountMinor: 19, OccurredAt: billNoon(in.Date), Cash: true}
	if err := checkPrivateCashTally(t.Context(), tx, f.vaultID, entry, mark); !errors.Is(err, errCashbookConflict) {
		t.Fatalf("cash counted twice: %v", err)
	}
	if err := checkPrivateStockParent(t.Context(), tx, f.vaultID, f.ownerAcct, entry, "out", true); !errors.Is(err, errInventoryConflict) {
		t.Fatalf("stock counted twice: %v", err)
	}
	_ = tx.Rollback(t.Context())
	for _, kind := range []string{EventEntryCreated, EventEntryAmended, EventEntryDeleted} {
		ev := f.membershipEvent(kind, f.anchorDeviceID, f.ownerAcct, entry, map[string]any{"changes": map[string]any{"amount_afn": 5}})
		ev.RelationshipID = &rel
		requireRejectedReason(t, f.pushAs(t, f.ownerAcct, ev), ev.EventID, "bill_required")
	}
	legacy := in
	legacy.BaseRevision, legacy.MutationID, legacy.Bill, legacy.Deleted = row.Revision, uuid.NewString(), nil, true
	putBill(t, f, id, legacy, nil, 409, "transaction_conflict")
	legacy.Deleted = false
	legacy.Date = "2024-03-01"
	putBill(t, f, id, legacy, nil, 409, "transaction_conflict")
	legacy.Date, legacy.PaymentMethod = in.Date, "bank"
	row = putBill(t, f, id, legacy, nil, 200, "")
	if !row.Bill.equal(in.Bill) {
		t.Fatal("legacy edit lost the linkage")
	}
	in.BaseRevision, in.MutationID, in.PaymentMethod = row.Revision, uuid.NewString(), "bank"
	in.Bill.PaidMinor, in.Date = 3, "2024-03-02"
	amend := billEvent(t, f, in, EventEntryAmended, entry)
	putBill(t, f, id, in, nil, 409, "transaction_conflict")
	stale := amend
	stale.HLC.PhysicalMS = create.HLC.PhysicalMS - 1
	f.signEvent(t, &stale, f.anchorPriv)
	putBill(t, f, id, in, &stale, 409, "transaction_conflict")
	row = putBill(t, f, id, in, &amend, 200, "")
	assertBillTotals(t, f, rel, 26, 3, 2)
	in.BaseRevision, in.MutationID = row.Revision, uuid.NewString()
	in.Bill.PaidMinor, in.Bill.EntryID = in.AmountMinor, ""
	paid := billEvent(t, f, in, EventEntryDeleted, entry)
	putBill(t, f, id, in, nil, 409, "transaction_conflict")
	row = putBill(t, f, id, in, &paid, 200, "")
	assertBillTotals(t, f, rel, 0, 4, 3)
	in.BaseRevision, in.MutationID = row.Revision, uuid.NewString()
	in.Bill.PaidMinor, in.Bill.EntryID = 0, entry
	reused := billEvent(t, f, in, EventEntryCreated, entry)
	putBill(t, f, id, in, &reused, 409, "transaction_conflict")
	in.Bill.EntryID = uuid.NewString()
	reopen := billEvent(t, f, in, EventEntryCreated, in.Bill.EntryID)
	row = putBill(t, f, id, in, &reopen, 200, "")
	assertBillTotals(t, f, rel, 29, 5, 4)
	in.BaseRevision, in.MutationID, in.Deleted = row.Revision, uuid.NewString(), true
	remove := billEvent(t, f, in, EventEntryDeleted, in.Bill.EntryID)
	putBill(t, f, id, in, &remove, 200, "")
	putBill(t, f, id, in, &remove, 200, "")
	assertBillTotals(t, f, rel, 0, 6, 5)
}

func TestLinkedBillStockRollbackAndEntitlements(t *testing.T) {
	f := newM2Fixture(t)
	person := transferContacts(t, f, f.ownerAcct)[0]
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	id, productID := uuid.NewString(), uuid.NewString()
	in := linkedSale(person)
	in.Bill.Items[0].ProductID = productID
	in.Stock = in.Bill.stock()
	in.Stock[0].UnitCostMinor = newCost(2)
	ev := billEvent(t, f, in, EventEntryCreated, in.Bill.EntryID)
	putBill(t, f, id, in, &ev, 403, "pro_required")
	setGold(t, f, f.ownerAcct, true)
	putBill(t, f, id, in, &ev, 404, "product_missing")
	assertBillTotals(t, f, in.Bill.RelationshipID, 0, 0, 0)
	product := sampleProduct()
	if _, err := f.svc.inventory(t.Context(), f.vaultID, f.ownerAcct, f.anchorDeviceID, "product", productID, 0, &product); err != nil {
		t.Fatal(err)
	}
	in.Stock[0].Quantity++
	putBill(t, f, id, in, &ev, 400, "invalid_transaction")
	in.Stock[0].Quantity--
	in.Bill.Items[1].ProductID = productID
	putBill(t, f, id, in, &ev, 400, "invalid_transaction")
	in.Bill.Items[1].ProductID = ""
	row := putBill(t, f, id, in, &ev, 200, "")
	if len(row.Stock) != 1 || !row.Stock[0].equal(in.Stock[0]) {
		t.Fatalf("linked bill lost stock cost: %+v", row.Stock)
	}
	setGold(t, f, f.ownerAcct, false)
	putBill(t, f, id, in, &ev, 200, "")
	assertBillTotals(t, f, in.Bill.RelationshipID, 19, 1, 1)
	in.MutationID, in.BaseRevision, in.Bill.PaidMinor = uuid.NewString(), row.Revision, 4
	in.Stock[0].UnitCostMinor = nil // A legacy client only sends the sale price.
	amend := billEvent(t, f, in, EventEntryAmended, in.Bill.EntryID)
	row = putBill(t, f, id, in, &amend, 200, "")
	if len(row.Stock) != 1 || row.Stock[0].UnitCostMinor == nil || *row.Stock[0].UnitCostMinor != 2 {
		t.Fatalf("linked bill edit lost stock cost: %+v", row.Stock)
	}
	assertBillTotals(t, f, in.Bill.RelationshipID, 25, 2, 2)
	in.MutationID, in.BaseRevision, in.Deleted = uuid.NewString(), row.Revision, true
	remove := billEvent(t, f, in, EventEntryDeleted, in.Bill.EntryID)
	putBill(t, f, id, in, &remove, 403, "pro_required")
	assertBillTotals(t, f, in.Bill.RelationshipID, 25, 2, 2)
	setGold(t, f, f.ownerAcct, true)
	putBill(t, f, id, in, &remove, 200, "")
	assertBillTotals(t, f, in.Bill.RelationshipID, 0, 3, 3)
}

func TestLinkedBillPermissionsAndCredit(t *testing.T) {
	f := newM2Fixture(t)
	person := transferContacts(t, f, f.ownerAcct)[0]
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	in := linkedSale(person)
	id := uuid.NewString()
	ev := billEvent(t, f, in, EventEntryCreated, in.Bill.EntryID)
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	run(`UPDATE vault_members SET role='manager',can_access_transactions=false WHERE vault_id=$1`, f.vaultID)
	putBill(t, f, id, in, &ev, 403, "transaction_forbidden")
	run(`UPDATE vault_members SET role='viewer',can_access_transactions=true WHERE vault_id=$1`, f.vaultID)
	putBill(t, f, id, in, &ev, 403, "transaction_forbidden")
	run(`UPDATE vault_members SET role='clerk' WHERE vault_id=$1`, f.vaultID)
	run(`INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,mode,updated_at_ms)
 VALUES($1,$2,18,'clerk_block',1)`, f.vaultID, in.Bill.RelationshipID)
	putBill(t, f, id, in, &ev, 422, "credit_limit_exceeded")
	run(`DELETE FROM customer_credit_limits WHERE vault_id=$1`, f.vaultID)
	putBill(t, f, id, in, &ev, 422, "credit_limit_exceeded")
	assertBillTotals(t, f, in.Bill.RelationshipID, 0, 0, 0)
	in.MutationID = uuid.NewString()
	ev = billEvent(t, f, in, EventEntryCreated, in.Bill.EntryID)
	putBill(t, f, id, in, &ev, 200, "")
	assertBillTotals(t, f, in.Bill.RelationshipID, 19, 1, 1)
}

func TestLinkedBillPrivateAndSigned(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	in := linkedSale(people[0])
	id := uuid.NewString()
	ev := billEvent(t, f, in, EventEntryCreated, in.Bill.EntryID)
	for _, fields := range []map[string]any{
		{"amount_afn": 0.29}, {"amount_afn": "0.19"}, {"type": "payment"}, {"currency": "USD"},
		{"occurred_at_ms": billNoon(in.Date) - 1}, {"recorded_at_ms": 0}, {"bill_balance": false},
		{"relationship_id": *people[1].RelationshipID}, {"entry_id": uuid.NewString()},
		{"payment_method": "cash"}, {"items": in.Bill.Items}, {"note": strings.Repeat("x", 65)},
	} {
		invalid := ev
		changeTransfer(t, f, &invalid, fields)
		putBill(t, f, id, in, &invalid, 400, "invalid_transaction")
	}
	invalid := ev
	invalid.EventSigB64 = nil
	putBill(t, f, id, in, &invalid, 400, "invalid_transaction")
	invalid = ev
	f.signEvent(t, &invalid, f.serverPriv)
	putBill(t, f, id, in, &invalid, 503, "bill_pending")
	invalid = ev
	invalid.ActorAccountID = nil
	f.signEvent(t, &invalid, f.anchorPriv)
	putBill(t, f, id, in, &invalid, 400, "invalid_transaction")
	in.Bill.CustomerID = *people[1].TargetID
	putBill(t, f, id, in, &ev, 422, "bill_requires_private_customer")
	in.Bill.CustomerID = *people[0].TargetID
	tab := uuid.NewString()
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
   VALUES($1,'a',$2,$3,$4,$5,NOW(),0,nextval('tab_party_history_order_seq'))`, tab, uuid.NewString(), f.ownerAcct, f.vaultID, in.Bill.RelationshipID); err != nil {
		t.Fatal(err)
	}
	putBill(t, f, id, in, &ev, 422, "bill_requires_private_customer")
	assertBillTotals(t, f, in.Bill.RelationshipID, 0, 0, 0)
}

func TestLinkedBillHistoricalSaleAndSettlement(t *testing.T) {
	f := newM2Fixture(t)
	id := uuid.NewString()
	person := transferContacts(t, f, f.ownerAcct)[0]
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	// A sale saved by the previous release had no customer or entry keys.
	historical := billSale()
	_, err := f.pool.Exec(t.Context(), `INSERT INTO book_transactions(
	  vault_id,revision,id,base_revision,mutation_id,account_id,kind,amount_minor,currency,occurred_on,category,note,deleted,stock,payment_method,bill)
	  VALUES($1,1,$2,0,$3,$4,'sale',29,'AFN','2024-02-29','','',false,'[]','cash',$5::jsonb)`, f.vaultID, id, historical.MutationID, f.ownerAcct, historical.Bill)
	if err != nil {
		t.Fatal(err)
	}
	historical.MutationID, historical.BaseRevision, historical.Bill = uuid.NewString(), 1, nil
	row := putBill(t, f, id, historical, nil, 200, "")
	if row.Bill == nil || row.Bill.EntryID != "" || row.Bill.PaidMinor != 10 {
		t.Fatal("historical bill changed")
	}
	assertBillTotals(t, f, *person.RelationshipID, 0, 2, 0)
	in := linkedSale(person)
	in.BaseRevision = row.Revision
	ev := billEvent(t, f, in, EventEntryCreated, in.Bill.EntryID)
	row = putBill(t, f, id, in, &ev, 200, "")
	rel := in.Bill.RelationshipID
	settled := f.membershipEvent(EventEntrySettled, f.anchorDeviceID, f.ownerAcct, rel, map[string]any{"settled_at_ms": f.pms, "currency": "AFN"})
	settled.RelationshipID = &rel
	f.signEvent(t, &settled, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, settled), 1)
	// The original retry is safe, but changing a closed chapter is not.
	putBill(t, f, id, in, &ev, 200, "")
	in.BaseRevision, in.MutationID, in.Deleted = row.Revision, uuid.NewString(), true
	remove := billEvent(t, f, in, EventEntryDeleted, in.Bill.EntryID)
	putBill(t, f, id, in, &remove, 422, "bill_requires_private_customer")
	assertBillTotals(t, f, rel, 19, 3, 1)
}
