package sync

import (
	"bytes"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestHawalaSettlementDeltas(t *testing.T) {
	_, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	f := &m2Fixture{vaultID: uuid.NewString(), ownerAcct: uuid.NewString(), anchorDeviceID: uuid.NewString(), anchorPriv: key, pms: 10000}
	a, b := uuid.NewString(), uuid.NewString()
	for _, pair := range [][2]string{{a, b}, {a, ""}, {"", b}, {"", ""}} {
		in := hawalaRequest(t, f, pair[0], pair[1])
		defaults := in.hawala.withSettlementDefaults()
		in.hawala = &defaults
		if !validHawalaEnvelope(in) {
			t.Fatalf("explicit legacy defaults rejected: %+v", defaults)
		}
		// Linking either cash party must not require a new posting.
		in.hawala.Sender.Relationship, in.hawala.Recipient.Relationship = a, b
		if !validHawalaEnvelope(in) {
			t.Fatalf("valid settlement rejected: %+v", in.hawala)
		}
		if len(in.Events) > 0 {
			in.hawala.Sender.Settlement, in.hawala.Recipient.Settlement = "cash", "cash"
			if validHawalaEnvelope(in) {
				t.Fatal("accepted debt or payment for a cash customer")
			}
		}
		in.hawala.Recipient.Relationship = a
		in.Events = nil
		if validHawalaEnvelope(in) {
			t.Fatal("same account on both cash sides")
		}
	}
	old := *hawalaRequest(t, f, a, b).hawala
	next := old
	next.Sender.Settlement = "cash"
	next.AmountMinor = 1000
	// The sender's original debt is reversed in full. The recipient's
	// payment changes only by the difference in amounts.
	edit := hawalaCorrection(t, f, next, 1, "edit", testHawalaLeg{a, "AFN", -12345}, testHawalaLeg{b, "AFN", 11345})
	if !validHawalaEnvelope(edit) || !validHawalaDeltas(edit, &old) {
		t.Fatal("incorrect ledger-to-cash correction")
	}
	edit.Events = edit.Events[1:]
	if validHawalaDeltas(edit, &old) {
		t.Fatal("accepted cash switch without reversing the previous debt")
	}
	cancel := hawalaCorrection(t, f, next, 2, "cancel", testHawalaLeg{b, "AFN", 1000})
	if !validHawalaEnvelope(cancel) || !validHawalaDeltas(cancel, &next) {
		t.Fatal("cancellation should reverse only the ledger side")
	}
}

func TestHawalaSettlementHistoryAndLegacyClients(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	owner, a := f.ownerAcct, *people[0].RelationshipID
	_, call := hawalaTestAPI(t, f)
	const createPath, changePath = "/v1/sync/hawala", "/v1/sync/hawala-change"
	journal := "/v1/vaults/" + f.vaultID + "/hawalas"
	cash := hawalaRequest(t, f, "", "")
	cash.hawala.Sender.Relationship, cash.hawala.Sender.Settlement = a, "cash"
	history := journal + "/" + cash.hawala.ID + "/history"
	call(owner, createPath, &cash, "2", 426)
	for range 2 {
		raw := call(owner, createPath, &cash, "3", 200)
		var res PushResponse
		if err := json.Unmarshal(raw, &res); err != nil || res.Hawala == nil || res.Hawala.Revision != 1 ||
			res.Hawala.hawalaInput != *cash.hawala || len(res.Accepted) != 0 || res.VaultServerSeqHigh != 2 {
			t.Fatalf("linked cash changed account postings: %s %v", raw, err)
		}
	}
	call(owner, journal, nil, "2", 426)
	call(owner, history, nil, "2", 426)
	var page hawalaPage
	raw := call(owner, journal, nil, "3", 200)
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Records) != 1 || page.Records[0].hawalaInput != *cash.hawala {
		t.Fatalf("linked cash not preserved: %s %v", raw, err)
	}
	// A v2 writer with a cached record could omit the cash flag on either
	// an edit or a cancellation. Check the locked head, not just the request.
	legacy := *cash.hawala
	legacy.Sender.Settlement = ""
	cancel := hawalaCorrection(t, f, legacy, 1, "cancel", testHawalaLeg{a, "AFN", -12345})
	call(owner, changePath, &cancel, "2", 426)
	call(owner, changePath, &cancel, "3", 400)
	legacy.District = "اول"
	edit := hawalaCorrection(t, f, legacy, 1, "edit")
	call(owner, changePath, &edit, "2", 426)
	call(owner, changePath, &edit, "3", 400)
	edit.hawalaChange.ExpectedRevision = 2
	call(owner, changePath, &edit, "2", 426)
	call(owner, changePath, &edit, "3", 409)
	// A v2 retry that omits the link must not return a stored v3 response.
	oldRetry := hawalaRequest(t, f, "", "")
	oldRetry.hawala.ID = cash.hawala.ID
	call(owner, createPath, &oldRetry, "2", 426)
	call(owner, createPath, &oldRetry, "3", 409)
	// A separate v2 transaction still works in the same book.
	safe := hawalaRequest(t, f, "", "")
	safe.hawala.Number = "1002"
	call(owner, createPath, &safe, "2", 200)
	safe.hawala.Recipient.Settlement = "cash"
	call(owner, createPath, &safe, "3", 200)
	call(owner, journal+"?after=1", nil, "2", 200)
	call(owner, journal+"/"+safe.hawala.ID+"/history", nil, "2", 200)
	legacy.Sender.Settlement = "ledger"
	edit = hawalaCorrection(t, f, legacy, 1, "edit", testHawalaLeg{a, "AFN", 12345})
	call(owner, changePath, &edit, "3", 200)
	// A changed settlement is not an idempotent retry, even when every
	// event and the mutation ID are the same.
	edit.hawala.Sender.Settlement = "cash"
	call(owner, changePath, &edit, "3", 409)
	edit.hawala.Sender.Settlement = ""
	call(owner, changePath, &edit, "2", 200)
	call(owner, journal, nil, "2", 200)
	call(owner, history, nil, "2", 426)
	noop := hawalaCorrection(t, f, *edit.hawala, 3, "edit")
	call(owner, changePath, &noop, "2", 400)
	cancel = hawalaCorrection(t, f, *edit.hawala, 3, "cancel", testHawalaLeg{a, "AFN", -12345})
	call(owner, changePath, &cancel, "2", 200)
	var audit struct {
		Records []hawalaHistoryRecord `json:"records"`
	}
	raw = call(owner, history, nil, "3", 200)
	if err := json.Unmarshal(raw, &audit); err != nil || len(audit.Records) != 3 ||
		audit.Records[0].Sender.Settlement != "cash" || audit.Records[1].Sender.Settlement != "ledger" ||
		!audit.Records[2].Cancelled || audit.Records[2].Sender.method() != "ledger" {
		t.Fatalf("incorrect settlement history: %s %v", raw, err)
	}
	pull, err := f.svc.PullEvents(t.Context(), PullInput{VaultID: f.vaultID, AccountID: owner, AfterServerSeq: 2})
	if err != nil || len(pull.Events) != 2 {
		t.Fatalf("unexpected account activity: %+v %v", pull, err)
	}
	for _, event := range pull.Events {
		if bytes.Contains(event.Payload, []byte("settlement")) {
			t.Fatal("journal settlement leaked into signed postings")
		}
	}
}

func TestHawalaSettlementEligibilityAndCredit(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	a, b := *people[0].RelationshipID, *people[1].RelationshipID
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	missing := hawalaRequest(t, f, "", "")
	missing.hawala.Sender.Relationship, missing.hawala.Sender.Settlement = uuid.NewString(), "cash"
	// The phone waits for the customer's own entry. It must not give up.
	if _, err := f.svc.PushEvents(ctx, missing); !errors.Is(err, errHawalaConflict) || !errors.Is(err, hawalaRefusal(rejectTransferPending)) {
		t.Fatalf("accepted missing cash customer: %v", err)
	}
	rec := httptest.NewRecorder()
	writeHawalaResponse(rec, nil, hawalaRefusal(rejectTransferPending))
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"error_code":"transfer_customer_pending"`) {
		t.Fatalf("the reason is lost: %d %s", rec.Code, rec.Body)
	}
	// Leaving the owner role clears previous grants. Grant journal access
	// to the new editor only after the role change has taken effect.
	exec(`UPDATE vault_members SET role='editor' WHERE vault_id=$1`, f.vaultID)
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1`, f.vaultID)
	exec(`INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,mode,updated_at_ms,restrict_editors)
		VALUES($1,$2,0,'clerk_block',1,true)`, f.vaultID, a)
	mixed := hawalaRequest(t, f, "", b)
	mixed.hawala.Sender.Relationship, mixed.hawala.Sender.Settlement = a, "cash"
	h := saveTestHawala(t, f, mixed, 1).hawalaInput
	// The same credit limit must apply as soon as a cash customer borrows.
	h.Sender.Settlement = "ledger"
	borrow := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", 12345})
	result, err := f.svc.PushEvents(ctx, borrow)
	if err != nil || result.Hawala != nil {
		t.Fatalf("credit change: %+v %v", result, err)
	}
	requireRejectedReason(t, result, borrow.Events[0].EventID, "credit_limit_exceeded")
	h.Sender.Settlement, h.Recipient.Settlement = "cash", "cash"
	saveTestHawala(t, f, hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{b, "AFN", 12345}), 2)
	// A linked customer who has joined a shared tab is no longer eligible
	// even for journal-only edits that would remove the cash link.
	tab := uuid.NewString()
	exec(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
		VALUES($1,'a',$2,$3,$4,$5,NOW(),0,nextval('tab_party_history_order_seq'))`, tab, uuid.NewString(), f.ownerAcct, f.vaultID, a)
	h.Sender.Relationship = ""
	if _, err := f.svc.PushEvents(ctx, hawalaCorrection(t, f, h, 2, "edit")); !errors.Is(err, hawalaRefusal(rejectTransferPrivate)) {
		t.Fatalf("accepted shared cash customer: %v", err)
	}
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	for _, rel := range []string{a, b} {
		if balance, err := CreditBalance(ctx, tx, f.vaultID, rel, "AFN"); err != nil || balance != 0 {
			t.Fatalf("unexpected balance %s %d %v", rel, balance, err)
		}
	}
}
