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
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/matee/kaata-backend/internal/auth"
)

func TestBillReplacementHasOneWinner(t *testing.T) {
	f := newM2Fixture(t)
	person := transferContacts(t, f, f.ownerAcct)[0]
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	sourceID := uuid.NewString()
	source := billSale()
	source.Bill.PaidMinor = source.AmountMinor
	old := putBill(t, f, sourceID, source, nil, 200, "")
	claim := &billReplacementSource{ID: sourceID, Revision: old.Revision, MutationID: old.MutationID}
	cash, linked := billSale(), linkedSale(person)
	cash.Bill.PaidMinor = cash.AmountMinor
	cash.Bill.Number, linked.Bill.Number = "CASH-COPY", "CUSTOMER-COPY"
	cash.Replacement, linked.Replacement = claim, claim
	ev := billEvent(t, f, linked, EventEntryCreated, linked.Bill.EntryID)
	ids := []string{uuid.NewString(), uuid.NewString()}
	bodies := []any{cash, map[string]any{"transaction": linked, "event": ev}}
	payloads := make([][]byte, len(bodies))
	for i, body := range bodies {
		payload, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		payloads[i] = payload
	}
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Get("/{vault_id}/transactions", h.BookTransactions)
	router.Put("/{vault_id}/transactions/{id}", h.BookTransactions)
	router.Put("/{vault_id}/transactions/{id}/bill", h.LinkedBill)
	token, err := auth.SignSession(testJWTSecret, f.ownerAcct, f.anchorDeviceID, "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	send := func(method, path string, payload []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/"+f.vaultID+"/transactions"+path, bytes.NewReader(payload))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Tab-Group", "1")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	paths := []string{"/" + ids[0], "/" + ids[1] + "/bill"}
	start := make(chan struct{})
	answers := make(chan int, 2)
	results := make([]*httptest.ResponseRecorder, 2)
	for i := range paths {
		go func(i int) {
			<-start
			results[i] = send("PUT", paths[i], payloads[i])
			answers <- i
		}(i)
	}
	close(start)
	<-answers
	<-answers
	winner := 0
	if results[0].Code != 200 {
		winner = 1
	}
	if accepted, refused := results[winner], results[1-winner]; accepted.Code != 200 || refused.Code != 409 ||
		!strings.Contains(refused.Body.String(), `"error_code":"bill_replacement_conflict"`) ||
		!strings.Contains(refused.Body.String(), ids[winner]) {
		t.Fatalf("replacement race: cash %d %s, linked %d %s", results[0].Code, results[0].Body, results[1].Code, results[1].Body)
	}
	// Delete the source, then replay both responses as if each phone had
	// lost its reply. The winning sale and its ledger event stay unchanged.
	source.BaseRevision, source.MutationID, source.Deleted = old.Revision, uuid.NewString(), true
	putBill(t, f, sourceID, source, nil, 200, "")
	if got := send("PUT", paths[winner], payloads[winner]); got.Code != 200 || got.Body.String() != results[winner].Body.String() {
		t.Fatalf("winner retry after deletion: %d %s", got.Code, got.Body)
	}
	if got := send("PUT", paths[1-winner], payloads[1-winner]); got.Code != 409 ||
		!strings.Contains(got.Body.String(), ids[winner]) {
		t.Fatalf("loser retry after deletion: %d %s", got.Code, got.Body)
	}
	var debt int64
	if winner == 1 {
		debt = linked.AmountMinor - linked.Bill.PaidMinor
	}
	assertBillTotals(t, f, linked.Bill.RelationshipID, debt, 3, winner)
	if got := send("GET", "", nil); got.Code != 200 ||
		!strings.Contains(got.Body.String(), `"supports_bill_replacements":true`) ||
		!strings.Contains(got.Body.String(), ids[winner]) ||
		strings.Contains(got.Body.String(), `"source_mutation_id"`) {
		t.Fatalf("legacy sale read: %d %s", got.Code, got.Body)
	}
}

func TestBillReplacementOneLivingAcrossRevisions(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	owner, vault, device := f.ownerAcct, f.vaultID, f.anchorDeviceID
	setGold(t, f, owner, true)
	productID := uuid.NewString()
	product := sampleProduct()
	product.OpeningMilli = 5000
	if _, err := f.svc.inventory(ctx, vault, owner, device, "product", productID, 0, &product); err != nil {
		t.Fatal(err)
	}
	sale := func(number string, source *bookTransaction) transactionInput {
		in := billSale()
		in.Bill.Number, in.Bill.PaidMinor, in.Bill.Items[0].ProductID = number, in.AmountMinor, productID
		in.Stock = in.Bill.stock()
		if source != nil {
			in.Replacement = &billReplacementSource{ID: source.ID, Revision: source.Revision, MutationID: source.MutationID}
		}
		return in
	}
	write := func(id string, input transactionInput) (bookTransaction, error) {
		result, err := f.svc.bookTransactions(ctx, vault, owner, device, id, 0, &input)
		if err != nil {
			return bookTransaction{}, err
		}
		return result.(bookTransaction), nil
	}
	save := func(id string, in transactionInput) bookTransaction {
		t.Helper()
		result, err := write(id, in)
		if err != nil {
			t.Fatalf("save %s: %v", id, err)
		}
		return result
	}
	remove := func(row bookTransaction) transactionInput {
		t.Helper()
		in := transactionInput{transactionChange: row.transactionChange, BaseRevision: row.Revision}
		in.MutationID, in.Deleted = uuid.NewString(), true
		in.BaseRevision = save(row.ID, in).Revision
		return in
	}
	totals := func(paid, movement int64) {
		t.Helper()
		var cash int64
		if err := f.pool.QueryRow(ctx, `SELECT COALESCE(SUM(amount_minor),0) FROM book_transactions
			 WHERE vault_id=$1 AND is_current AND NOT deleted AND payment_method='cash'`, vault).Scan(&cash); err != nil || cash != paid {
			t.Fatalf("cash %d, want %d: %v", cash, paid, err)
		}
		var stock int64
		if err := f.pool.QueryRow(ctx, `SELECT COALESCE(SUM(-(line->>'qty_milli')::bigint),0)
			 FROM book_transactions, jsonb_array_elements(stock) line
			 WHERE vault_id=$1 AND is_current AND NOT deleted AND line->>'product_id'=$2`, vault, productID).
			Scan(&stock); err != nil || stock != movement {
			t.Fatalf("stock movement %d, want %d: %v", stock, movement, err)
		}
	}
	sourceID := uuid.NewString()
	sourceInput := sale("SOURCE", nil)
	source := save(sourceID, sourceInput)
	firstID := uuid.NewString()
	firstInput := sale("FIRST-COPY", &source)
	first := save(firstID, firstInput)

	sourceInput.BaseRevision, sourceInput.MutationID, sourceInput.Note = source.Revision, uuid.NewString(), "Note only"
	source = save(sourceID, sourceInput)
	delayedID := uuid.NewString()
	delayedInput := sale("NEWER-CLAIM", &source)
	putBill(t, f, delayedID, delayedInput, nil, 409, `"replacement_id":"`+firstID+`"`)
	totals(58, -1000)
	if _, err := f.pool.Exec(ctx, `INSERT INTO bill_replacements(vault_id,source_id,source_revision,source_mutation_id,
		 replacement_id,replacement_mutation_id,account_id) VALUES($1,$2,$3,$4,gen_random_uuid(),gen_random_uuid(),$5)`,
		vault, sourceID, source.Revision, source.MutationID, owner); err == nil {
		t.Fatal("database admitted a second living claim")
	} else {
		var duplicate *pgconn.PgError
		if !errors.As(err, &duplicate) || duplicate.ConstraintName != "bill_replacements_one_living" {
			t.Fatalf("expected living claim uniqueness, got %v", err)
		}
	}

	deleted := remove(first)
	putBill(t, f, firstID, firstInput, nil, 409, "bill_replacement_source_changed")
	putBill(t, f, delayedID, delayedInput, nil, 409, `"replacement_id":"`+firstID+`"`)
	deleted.Deleted, deleted.MutationID = false, uuid.NewString()
	putBill(t, f, firstID, deleted, nil, 409, "transaction_conflict")

	type answer struct {
		bill bookTransaction
		err  error
	}
	answers := make(chan answer, 3)
	start := make(chan struct{})
	for i := range cap(answers) {
		id, input := uuid.NewString(), sale(fmt.Sprintf("REPLACEMENT-%d", i), &source)
		go func() {
			<-start
			bill, err := write(id, input)
			answers <- answer{bill, err}
		}()
	}
	close(start)
	var winner bookTransaction
	var losers []*billReplacementConflict
	for range cap(answers) {
		result := <-answers
		if result.err == nil {
			if winner.ID != "" {
				t.Fatal("two of the three claims were accepted")
			}
			winner = result.bill
			continue
		}
		var conflict *billReplacementConflict
		if !errors.As(result.err, &conflict) {
			t.Fatalf("unexpected refusal: %v", result.err)
		}
		losers = append(losers, conflict)
	}
	if winner.ID == "" || len(losers) != 2 || losers[0].id != winner.ID || losers[1].id != winner.ID {
		t.Fatalf("unexpected outcomes: winner=%s losers=%+v", winner.ID, losers)
	}
	putBill(t, f, firstID, firstInput, nil, 409, "bill_replacement_source_changed")
	if winner.ReplacesBill == nil || winner.ReplacesBill.ID != sourceID || winner.ReplacesBill.Revision != source.Revision {
		t.Fatalf("the confirmed sale lost its original: %+v", winner.ReplacesBill)
	}

	next := linkedSale(transferContacts(t, f, owner)[0])
	next.Replacement = &billReplacementSource{ID: winner.ID, Revision: winner.Revision, MutationID: winner.MutationID}
	nextID := uuid.NewString()
	event := billEvent(t, f, next, EventEntryCreated, next.Bill.EntryID)
	putBill(t, f, nextID, next, &event, 409, `"source_id":"`+sourceID+`"`)
	otherDelayedID := uuid.NewString()
	otherDelayed := sale("SECOND-DELAYED", &source)
	putBill(t, f, otherDelayedID, otherDelayed, nil, 409, `"replacement_id":"`+winner.ID+`"`)

	remove(source)
	totals(29, -500)
	putBill(t, f, nextID, next, &event, 409, `"source_id":"`+sourceID+`"`)
	chain := save(uuid.NewString(), sale("REPLACEMENT-OF-COPY", &winner))
	remove(winner)
	putBill(t, f, otherDelayedID, otherDelayed, nil, 409, `"replacement_id":"`+winner.ID+`"`)
	totals(29, -500)
	var live string
	if err := f.pool.QueryRow(ctx, `SELECT replacement_id FROM bill_replacements WHERE vault_id=$1 AND NOT released`, vault).Scan(&live); err != nil || live != chain.ID {
		t.Fatalf("chain claim: %s %v", live, err)
	}
}
