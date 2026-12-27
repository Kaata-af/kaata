package tabs

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/matee/kaata-backend/internal/db"
	"github.com/matee/kaata-backend/internal/credit"
	syncapi "github.com/matee/kaata-backend/internal/sync"
)

func correctionFor(e Entry) CorrectionInput {
	note := "corrected note"
	return CorrectionInput{RemovalInput{"request", uuid.NewString(), &e.Rev},
		&Replacement{"120.35", "b_to_a", e.OccurredAtMS - 86400000, &note}}
}

func vote(id, action string) CorrectionInput {
	return CorrectionInput{RemovalInput{action, id, nil}, nil}
}

func TestCorrectionLegacyPullReplayAndInbox(t *testing.T) {
	f := newHTTPFixture(t)
	a, b := settlementParties(t, f.tabFixture)
	e := acceptedRemovalEntry(t, f.tabFixture, a, b, "a_to_b", "100")
	path := "/v1/tabs/" + a.TabID + "/entries/" + e.ID + "/correction"
	ja, jb := "Bearer "+f.jwtFor(t, f.acctA), "Bearer "+f.jwtFor(t, f.acctB)
	in := correctionFor(e)
	post := func(jwt string, input any, code string, role ...string) EntryResponse {
		t.Helper()
		r := f.do(t, "POST", path, jwt, input, role...)
		if code != "" {
			if r.status < 400 || r.json(t)["error_code"] != code {
				t.Fatalf("want %s: %d %s", code, r.status, r.body)
			}
			return EntryResponse{}
		}
		var out EntryResponse
		if r.status != 200 || r.header.Get("Cache-Control") != "no-store" || json.Unmarshal(r.body, &out) != nil {
			t.Fatalf("POST: %d %s", r.status, r.body)
		}
		return out
	}
	if r := f.do(t, "POST", path, "", in); r.status != 404 {
		t.Fatal("anonymous proposal")
	}
	post(ja, vote(in.RequestID, "request"), "invalid_correction")
	bad := correctionFor(e)
	bad.Replacement.Amount = "0"
	post(ja, bad, "invalid_amount")
	bad.Replacement.Amount = "1"
	bad.Replacement.Direction = "me"
	post(ja, bad, "invalid_direction")
	bad.Replacement.Direction = "a_to_b"
	bad.Replacement.OccurredAtMS = 0
	post(ja, bad, "invalid_occurred_at")
	unchanged := correctionFor(e)
	unchanged.Replacement = &Replacement{e.Amount, e.Direction, e.OccurredAtMS, e.Note}
	post(ja, unchanged, "invalid_correction")
	messages := make(chan map[string]any, 2)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var message map[string]any
		if err := json.NewDecoder(r.Body).Decode(&message); err != nil {
			t.Error(err)
		}
		messages <- message
		_, _ = w.Write([]byte(`{"data":{"status":"ok","id":"proposal-ticket"}}`))
	}))
	defer provider.Close()
	f.svc.push = &pushClient{client: provider.Client(), baseURL: provider.URL}
	if r := f.do(t, "POST", "/v1/tabs/"+a.TabID+"/notifications", jb, map[string]any{
		"install_id": uuid.NewString(), "token": "ExpoPushToken[synthetic_correction]", "locale": "en",
	}); r.status != 200 {
		t.Fatalf("registration: %d %s", r.status, r.body)
	}
	req := post(ja, in, "")
	if _, err := f.svc.deliverPush(t.Context()); err != nil {
		t.Fatal(err)
	}
	select {
	case message := <-messages:
		body, _ := message["body"].(string)
		if message["categoryId"] != nil || !strings.Contains(body, "−100 AFN") || !strings.Contains(body, "+120.35 AFN") {
			t.Fatalf("unexpected correction push: %+v", message)
		}
	default:
		t.Fatal("no proposal push")
	}
	if !reflect.DeepEqual(req, post(ja, in, "")) || req.Entry.Proposal == nil ||
		req.Entry.Proposal.WaitingFor != "b" || req.Entry.Proposal.RequesterAccountID != f.acctA ||
		req.Entry.RemovalState != nil || req.Tab.Balance["a"] != "100" || req.Tab.ConfirmedBalance["b"] != "-100" {
		t.Fatalf("proposal affected money or evidence: %+v", req)
	}
	in.Replacement.Amount = "500"
	post(ja, in, "correction_conflict")
	approve := vote(in.RequestID, "approve")
	approve.ExpectedRev = &e.Rev
	post(jb, approve, "stale_review")
	approve.ExpectedRev = &req.Entry.Rev
	seedMember(t, f.pool, f.vaultB, f.acctA, "editor")
	post(ja, approve, "correction_wrong_party", "b")
	post(jb, vote(in.RequestID, "withdraw"), "correction_wrong_party")
	if _, err := f.svc.Removal(t.Context(), b, e.ID, approve.RemovalInput); !errors.Is(err, ErrRemovalConflict) {
		t.Fatalf("legacy endpoint acted on correction: %v", err)
	}
	for _, locale := range []string{"en", "fa", "ps"} {
		page, err := f.svc.listInbox(t.Context(), f.acctB, locale, 0, nil)
		if err != nil || len(page.Items) == 0 {
			t.Fatal(err)
		}
		first := page.Items[0]
		if first.Kind != "entry_correction_requested" || first.EntryID != e.ID ||
			!strings.Contains(first.Body, "−100 AFN") || !strings.Contains(first.Body, "+120.35 AFN") ||
			strings.Contains(first.Body, "corrected note") || (locale == "en") != strings.Contains(first.Body, "Update Kaata") {
			t.Fatalf("%s: %+v", locale, first)
		}
	}
	out := post(jb, approve, "")
	if !reflect.DeepEqual(out, post(jb, approve, "")) || len(out.Entries) != 3 ||
		out.Tab.ConfirmedBalance["a"] != "-120.35" || out.Tab.Balance["b"] != "120.35" {
		t.Fatalf("approval: %+v", out)
	}
	post(jb, vote(in.RequestID, "decline"), "correction_conflict")
	delta, err := f.svc.Get(t.Context(), b, req.Tab.Rev)
	if err != nil || len(delta.Entries) != 3 {
		t.Fatalf("incomplete delta: %+v %v", delta, err)
	}
	old, void, next := delta.Entries[0], delta.Entries[1], delta.Entries[2]
	if old.Proposal != nil || *old.ReplacedByEntryID != next.ID || *next.ReplacesEntryID != old.ID ||
		*old.VoidedByEntryID != void.ID || *void.VoidsEntryID != old.ID || void.Direction != "b_to_a" ||
		next.Seq != void.Seq+1 || next.Rev != old.Rev || void.Rev != old.Rev ||
		next.OccurredAtMS != in.Replacement.OccurredAtMS || *next.Note != "corrected note" ||
		*next.AuthorAccountID != f.acctA || *next.ReviewerAccountID != f.acctB {
		t.Fatalf("broken audit chain: %+v", delta.Entries)
	}
	old.Rev, old.VoidedByEntryID, old.ReplacedByEntryID = e.Rev, nil, nil
	if !reflect.DeepEqual(old, e) {
		t.Fatal("original terms or first review changed")
	}
	// f64e7537 and db0bfcb3 consume only known statuses and ignore new keys.
	var legacy []struct {
		Amount, Direction, Kind, Status string
		Voided *string `json:"voided_by_entry_id"`
	}
	wire, _ := json.Marshal(delta.Entries)
	if err := json.Unmarshal(wire, &legacy); err != nil {
		t.Fatal(err)
	}
	var balance int64
	for _, row := range legacy {
		if row.Status != "accepted" || (row.Kind != "entry" && row.Kind != "void") {
			t.Fatal(row)
		}
		if row.Kind != "void" && row.Voided == nil {
			minor, _ := parseAmountMinor(row.Amount)
			if row.Direction == "b_to_a" {
				minor = -minor
			}
			balance += minor
		}
	}
	if balance != -12035 {
		t.Fatal(balance)
	}

	// A lost reply may be retried after the next tally was itself corrected.
	// The ack must include all three generations, even on a note-only edit.
	path = "/v1/tabs/" + a.TabID + "/entries/" + next.ID + "/correction"
	noteOnly := CorrectionInput{RemovalInput{"request", uuid.NewString(), &next.Rev},
		&Replacement{next.Amount, next.Direction, next.OccurredAtMS, nil}}
	post(jb, noteOnly, "")
	successor := post(ja, vote(noteOnly.RequestID, "approve"), "", "a")
	path = "/v1/tabs/" + a.TabID + "/entries/" + e.ID + "/correction"
	replay := post(jb, approve, "")
	if len(replay.Entries) != 5 || replay.Tab.Balance["a"] != "-120.35" ||
		replay.Tab.Rev != successor.Tab.Rev || replay.Entries[4].Note != nil ||
		*replay.Entries[2].ReplacedByEntryID != replay.Entries[4].ID {
		t.Fatalf("incomplete chain on replay: %+v", replay)
	}
}

func TestCorrectionWithdrawalAndClose(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	a, b := settlementParties(t, f)
	e := acceptedRemovalEntry(t, f, a, b, "a_to_b", "1")
	for _, action := range []string{"decline", "withdraw"} {
		in := correctionFor(e)
		if _, err := f.svc.Correction(ctx, a, e.ID, in); err != nil {
			t.Fatal(err)
		}
		actor := b
		if action == "withdraw" {
			actor = a
		}
		for range 2 {
			r, err := f.svc.Correction(ctx, actor, e.ID, vote(in.RequestID, action))
			if err != nil || r.Entry.Proposal != nil || r.Tab.Balance["a"] != "1" {
				t.Fatalf("%s: %+v %v", action, r, err)
			}
			e = r.Entry
		}
	}
	rm := requestRemoval(t, f, b, e)
	undo := RemovalInput{"withdraw", *rm.RemovalRequestID, &rm.Rev}
	if _, err := f.svc.Removal(ctx, a, e.ID, undo); !errors.Is(err, ErrRemovalWrongParty) {
		t.Fatal(err)
	}
	for range 2 {
		r, err := f.svc.Removal(ctx, b, e.ID, undo)
		if err != nil || r.Entry.RemovalState != nil || r.Entry.Proposal != nil {
			t.Fatalf("removal withdrawal: %+v %v", r, err)
		}
		e = r.Entry
	}
	rm = requestRemoval(t, f, a, e)
	declined, err := f.svc.Removal(ctx, b, e.ID, RemovalInput{"decline", *rm.RemovalRequestID, &rm.Rev})
	if err != nil {
		t.Fatal(err)
	}
	edit := correctionFor(declined.Entry)
	if _, err = f.svc.Correction(ctx, a, e.ID, edit); err != nil {
		t.Fatal(err)
	}
	cancel, err := f.svc.Correction(ctx, a, e.ID, vote(edit.RequestID, "withdraw"))
	if err != nil || cancel.Entry.RemovalState == nil || *cancel.Entry.RemovalState != "declined" {
		t.Fatalf("withdraw erased earlier decline: %+v %v", cancel, err)
	}
	requestRemoval(t, f, a, cancel.Entry)
	other := acceptedRemovalEntry(t, f, a, b, "b_to_a", "1")
	in := correctionFor(other)
	r, err := f.svc.Correction(ctx, b, other.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.svc.Close(ctx, b); err != nil {
		t.Fatal(err)
	}
	d, err := f.svc.Get(ctx, a, r.Tab.Rev)
	if err != nil || len(d.Entries) != 2 || d.Tab.Balance["a"] != "0" {
		t.Fatalf("close delta: %+v %v", d, err)
	}
	for _, row := range d.Entries {
		if row.Proposal != nil || row.RemovalState != nil || row.VoidedByEntryID != nil {
			t.Fatal(row)
		}
	}
	var closed int
	if err := f.pool.QueryRow(ctx, "SELECT count(*) FROM tab_entry_proposal_ends WHERE tab_id=$1 AND state='closed'", a.TabID).Scan(&closed); err != nil || closed != 2 {
		t.Fatalf("closed=%d %v", closed, err)
	}
	if _, err = f.svc.Correction(ctx, a, other.ID, vote(in.RequestID, "approve")); !errors.Is(err, ErrTabClosed) {
		t.Fatal(err)
	}
}

func TestCorrectionRaces(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	race := func(x, y func() error) (error, error) {
		start := make(chan struct{})
		one, two := make(chan error, 1), make(chan error, 1)
		go func() { <-start; one <- x() }()
		go func() { <-start; two <- y() }()
		close(start)
		return <-one, <-two
	}
	for _, action := range []string{"approve", "decline", "withdraw", "close", "remove", "settle", "void", "correct"} {
		t.Run(action, func(t *testing.T) {
			a, b := settlementParties(t, f)
			e := acceptedRemovalEntry(t, f, a, b, "a_to_b", "100")
			acceptedRemovalEntry(t, f, a, b, "b_to_a", "100")
			in := correctionFor(e)
			request := func() error {
				_, err := f.svc.Correction(ctx, a, e.ID, in)
				return err
			}
			rev := currentSettlementRev(t, f, a)
			if action == "remove" || action == "settle" || action == "correct" {
				x, y := race(request, func() error {
					switch action {
					case "settle":
						_, err := f.svc.Settle(ctx, b, SettleInput{ID: uuid.NewString(), ExpectedRev: rev})
						return err
					case "correct":
						_, err := f.svc.Correction(ctx, b, e.ID, correctionFor(e))
						return err
					default:
						_, err := f.svc.Removal(ctx, b, e.ID, RemovalInput{"request", uuid.NewString(), &e.Rev})
						return err
					}
				})
				if (x == nil) == (y == nil) ||
					(x != nil && !errors.Is(x, ErrStaleReview) && !errors.Is(x, ErrSettledRecord)) ||
					(y != nil && !errors.Is(y, ErrStaleReview) && !errors.Is(y, ErrStaleSettlement)) {
					t.Fatalf("request race: %v %v", x, y)
				}
				return
			}
			if err := request(); err != nil {
				t.Fatal(err)
			}
			if _, err := f.svc.Settle(ctx, b, SettleInput{ID: uuid.NewString(), ExpectedRev: currentSettlementRev(t, f, a)}); !errors.Is(err, ErrSettlementPending) {
				t.Fatalf("settled open correction: %v", err)
			}
			x, y := race(func() error {
				_, err := f.svc.Correction(ctx, b, e.ID, vote(in.RequestID, "approve"))
				return err
			}, func() error {
				switch action {
				case "close":
					_, err := f.svc.Close(ctx, a)
					return err
				case "void":
					_, err := f.svc.Void(ctx, a, e.ID)
					return err
				}
				actor := b
				if action == "withdraw" {
					actor = a
				}
				_, err := f.svc.Correction(ctx, actor, e.ID, vote(in.RequestID, action))
				return err
			})
			switch action {
			case "approve":
				if x != nil || y != nil {
					t.Fatalf("same vote: %v %v", x, y)
				}
			case "close":
				if y != nil || (x != nil && !errors.Is(x, ErrTabClosed)) {
					t.Fatalf("close: %v %v", x, y)
				}
			case "void":
				if x != nil || (!errors.Is(y, ErrReviewFinal) && !errors.Is(y, ErrAlreadyVoided)) {
					t.Fatalf("void: %v %v", x, y)
				}
			default:
				if (x == nil) == (y == nil) || (!errors.Is(x, ErrCorrectionConflict) && !errors.Is(y, ErrCorrectionConflict)) {
					t.Fatalf("two verdicts: %v %v", x, y)
				}
			}
			d, err := f.svc.Get(ctx, a, 0)
			if err != nil || (x == nil && (len(d.Entries) != 4 || d.Tab.Balance["a"] != "-220.35")) ||
				(x != nil && (len(d.Entries) != 2 || d.Tab.Balance["a"] != "0")) {
				t.Fatalf("partial or duplicate vote %+v %v", d, err)
			}
			for _, entry := range d.Entries {
				if entry.Proposal != nil {
					t.Fatal("stranded proposal")
				}
			}
		})
	}
}

func TestCorrectionEligibilityAndAuthority(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, state := range []string{"pending", "disputed", "notify", "notify_one_way", "voided", "closed", "settled", "carried", "receipt", "stock", "cash", "requester", "approver"} {
		t.Run(state, func(t *testing.T) {
			a, b := settlementParties(t, f)
			e := f.append(t, a, "a_to_b", "10", 1790000000000).Entry
			want := ErrCorrectionIneligible
			if state == "disputed" {
				if _, err := f.svc.Dispute(ctx, b, e.ID, ""); err != nil {
					t.Fatal(err)
				}
			} else if state != "pending" && state != "voided" {
				e = mustAcceptRemoval(t, f, b, e)
			}
			in := correctionFor(e)
			actor := a
			if state == "stock" || state == "requester" || state == "approver" {
				if _, err := f.svc.Correction(ctx, a, e.ID, in); err != nil {
					t.Fatal(err)
				}
				in = vote(in.RequestID, "approve")
				actor = b
			}
			switch state {
			case "notify", "notify_one_way":
				mustRemovalSQL(t, f, "UPDATE tabs SET recording_mode=$2 WHERE id=$1", a.TabID, state)
			case "voided":
				if _, err := f.svc.Void(ctx, a, e.ID); err != nil {
					t.Fatal(err)
				}
			case "closed":
				if _, err := f.svc.Close(ctx, a); err != nil {
					t.Fatal(err)
				}
				want = ErrTabClosed
			case "settled":
				acceptedRemovalEntry(t, f, a, b, "b_to_a", "10")
				if _, err := f.svc.Settle(ctx, a, SettleInput{ID: uuid.NewString(), ExpectedRev: currentSettlementRev(t, f, a)}); err != nil {
					t.Fatal(err)
				}
				want = ErrSettledRecord
			case "carried":
				later, peer := settlementParties(t, f)
				opening := acceptedRemovalEntry(t, f, later, peer, "a_to_b", "10")
				mustRemovalSQL(t, f, "UPDATE tab_parties SET relationship_id=$2,history_order=CASE WHEN tab_id=$3 THEN 1 ELSE 2 END WHERE role='a' AND tab_id IN ($1,$3)", later.TabID, uuid.NewString(), a.TabID)
				mustRemovalSQL(t, f, "UPDATE tab_entries SET kind='opening' WHERE id=$1", opening.ID)
				want = ErrRecordedHistoryFinal
			case "receipt":
				mustRemovalSQL(t, f, "UPDATE tab_entries SET receipt_method='cash',direction='b_to_a' WHERE id=$1", e.ID)
				want = ErrCorrectionCash
			case "stock":
				mustRemovalSQL(t, f, `INSERT INTO inventory_records(vault_id,revision,base_revision,kind,id,data,mutation_id)
				 VALUES($1,1,0,'shared',$2,'{"direction":"out","stock":[{}],"voided":false}',gen_random_uuid())`, f.vaultA, e.ID)
				want = ErrCorrectionStock
			case "cash":
				mustRemovalSQL(t, f, `INSERT INTO cashbook_records(vault_id,revision,base_revision,kind,id,data,mutation_id)
				 VALUES($1,1,0,'shared',$2,'{"cash":true}',gen_random_uuid())`, f.vaultA, e.ID)
				want = ErrCorrectionCash
			case "requester", "approver":
				account := f.acctA
				want = ErrRequesterUnavailable
				if state == "approver" {
					account = f.acctB
					want = ErrRoleInsufficient
				}
				mustRemovalSQL(t, f, "UPDATE vault_members SET role='viewer' WHERE account_id=$1", account)
				defer mustRemovalSQL(t, f, "UPDATE vault_members SET role='owner' WHERE account_id=$1", account)
			}
			rev := currentSettlementRev(t, f, a)
			if _, err := f.svc.Correction(ctx, actor, e.ID, in); !errors.Is(err, want) {
				t.Fatalf("want %v got %v", want, err)
			}
			if currentSettlementRev(t, f, a) != rev {
				t.Fatal("refusal bumped rev")
			}
		})
	}
}

func TestCorrectionCreditFinalState(t *testing.T) {
	f := newTabFixture(t)
	f.svc.SetCreditBalanceReader(syncapi.CreditBalance)
	ctx := t.Context()
	for _, side := range []string{"requester", "approver"} {
		t.Run(side, func(t *testing.T) {
			a, b := settlementParties(t, f)
			rel := uuid.NewString()
			mustRemovalSQL(t, f, `UPDATE tab_parties SET relationship_id=$2,history_order=nextval('tab_party_history_order_seq'),linked_at_ms=0 WHERE tab_id=$1 AND role='a'`, a.TabID, rel)
			a, err := f.svc.PartyByAccount(ctx, a.TabID, f.acctA)
			if err != nil {
				t.Fatal(err)
			}
			acceptedRemovalEntry(t, f, a, b, "a_to_b", "160")
			e := acceptedRemovalEntry(t, f, a, b, "b_to_a", "80")
			editor := seedAccount(t, f.pool, uuid.NewString()+"@example.com", "Editor")
			seedMember(t, f.pool, f.vaultA, editor, "editor")
			p, err := f.svc.PartyByAccount(ctx, a.TabID, editor)
			if err != nil {
				t.Fatal(err)
			}
			mustRemovalSQL(t, f, `INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,max_pay_minor,mode,restrict_editors,updated_at_ms) VALUES($1,$2,10000,10000,'clerk_block',true,1)`, f.vaultA, rel)
			requester, approver := p, b
			if side == "approver" {
				requester, approver = b, p
			}
			in := correctionFor(e)
			in.Replacement.Amount = "59.99"
			want := credit.ErrLimit
			if side == "requester" {
				if _, err := f.svc.Correction(ctx, requester, e.ID, in); !errors.Is(err, credit.ErrLimit) {
					t.Fatalf("requester should see their own limit: %v", err)
				}
				mustRemovalSQL(t, f, "UPDATE customer_credit_limits SET max_collect_minor=20000 WHERE relationship_id=$1", rel)
				want = ErrRequesterUnavailable
			}
			before, err := f.svc.Correction(ctx, requester, e.ID, in)
			if err != nil {
				t.Fatal(err)
			}
			mustRemovalSQL(t, f, "UPDATE customer_credit_limits SET max_collect_minor=10000 WHERE relationship_id=$1", rel)
			if _, err := f.svc.Correction(ctx, approver, e.ID, vote(in.RequestID, "approve")); !errors.Is(err, want) {
				t.Fatalf("bypassed cap: %v", err)
			}
			after, err := f.svc.Get(ctx, a, 0)
			if err != nil || after.Tab.Rev != before.Tab.Rev || len(after.Entries) != 2 || after.Tab.Balance["a"] != "80" {
				t.Fatalf("partial credit refusal: %+v %v", after, err)
			}
			declined, err := f.svc.Correction(ctx, approver, e.ID, vote(in.RequestID, "decline"))
			if err != nil {
				t.Fatal(err)
			}
			// Removing the payment alone breaches 100, replacing it with 60 is legal.
			in = correctionFor(declined.Entry)
			in.Replacement.Amount = "60"
			if _, err := f.svc.Correction(ctx, requester, e.ID, in); err != nil {
				t.Fatal(err)
			}
			done, err := f.svc.Correction(ctx, approver, e.ID, vote(in.RequestID, "approve"))
			if err != nil || done.Tab.Balance["a"] != "100" {
				t.Fatalf("checked intermediate state: %+v %v", done, err)
			}
		})
	}
}

func TestCorrectionKeepsReceiptsAndSchedule(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	a, b := settlementParties(t, f)
	e := acceptedRemovalEntry(t, f, a, b, "a_to_b", "100")
	due := scheduleForTest(t, f, a, e.ID)
	key, photo, voice, pdf := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	mustRemovalSQL(t, f, `INSERT INTO media_objects(object_key,byte_size,sha256,activated_at)
	 VALUES($1,3,decode(repeat('ab',32),'hex'),now())`, key)
	mustRemovalSQL(t, f, `INSERT INTO tally_attachments(id,entry_id,shared_entry_id,vault_id,uploader_id,content_type,byte_size,media,object_key)
	 VALUES($1,$4,$4,$5,$6,'image/jpeg',3,'pic',NULL),($2,$4,$4,$5,$6,'audio/mp4',3,'msg',NULL),
	 ($3,$4,$4,$5,$6,'application/pdf',3,NULL,$7)`, photo, voice, pdf, e.ID, f.vaultA, f.acctA, key)
	// The peer's private negative cash answer is not a cash mark.
	mustRemovalSQL(t, f, `INSERT INTO cashbook_records(vault_id,revision,base_revision,kind,id,data,mutation_id)
	 VALUES($1,1,0,'shared',$2,'{"cash":false}',gen_random_uuid())`, f.vaultB, e.ID)
	checkFiles := func(id string) {
		t.Helper()
		var count int
		err := f.pool.QueryRow(ctx, `SELECT count(*) FROM tally_attachments m
		 LEFT JOIN media_objects o USING (object_key) WHERE m.entry_id=$1 AND m.shared_entry_id=$1
		  AND m.removed_at IS NULL AND m.pending_until IS NULL AND m.vault_id=$2 AND m.uploader_id=$3
		  AND ((m.id=$4 AND m.media='pic') OR (m.id=$5 AND m.media='msg')
		   OR (m.id=$6 AND o.object_key=$7 AND o.retired_at IS NULL AND o.activated_at IS NOT NULL))`,
			id, f.vaultA, f.acctA, photo, voice, pdf, key).Scan(&count)
		if err != nil || count != 3 {
			t.Fatalf("live receipts on %s = %d, %v", id, count, err)
		}
	}
	change := correctionFor(e)
	change.Replacement.Direction = e.Direction
	if _, err := f.svc.Correction(ctx, a, e.ID, change); err != nil {
		t.Fatal(err)
	}
	checkFiles(e.ID)
	mustRemovalSQL(t, f, "UPDATE tab_due_reminders SET due_at_ms=1 WHERE tab_id=$1", a.TabID)
	if sent, err := f.svc.dispatchDueReminder(ctx); err != nil || sent {
		t.Fatalf("consumed paused schedule: %v %v", sent, err)
	}
	mustRemovalSQL(t, f, "UPDATE tab_due_reminders SET due_at_ms=$2 WHERE tab_id=$1", a.TabID, due)
	out, err := f.svc.Correction(ctx, b, e.ID, vote(change.RequestID, "approve"))
	if err != nil {
		t.Fatal(err)
	}
	next := out.Entries[2]
	checkFiles(next.ID)
	state, err := f.svc.dueReminder(ctx, b, nil)
	if err != nil || state.Reminder == nil || state.Reminder.EntryID != next.ID || state.Reminder.DueAtMS != due {
		t.Fatalf("lost schedule: %+v %v", state, err)
	}
	dispatchForTest(t, f, a.TabID, 2)
	var count int
	if err = f.pool.QueryRow(ctx, "SELECT count(*) FROM tab_notifications WHERE event_kind='shared_due' AND entry_id=$1", next.ID).Scan(&count); err != nil || count != 2 {
		t.Fatalf("wrong reminder target: %v %v", count, err)
	}
	change = correctionFor(next)
	if _, err = f.svc.Correction(ctx, b, next.ID, change); err != nil {
		t.Fatal(err)
	}
	out, err = f.svc.Correction(ctx, a, next.ID, vote(change.RequestID, "approve"))
	if err != nil {
		t.Fatal(err)
	}
	checkFiles(out.Entries[2].ID)
}

func TestCorrectionDirectionChangeEndsReminder(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	a, b := settlementParties(t, f)
	e := acceptedRemovalEntry(t, f, a, b, "a_to_b", "7")
	scheduleForTest(t, f, a, e.ID)
	in := correctionFor(e)
	if _, err := f.svc.Correction(ctx, a, e.ID, in); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Correction(ctx, b, e.ID, vote(in.RequestID, "approve")); err != nil {
		t.Fatal(err)
	}
	var exists bool
	if err := f.pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM tab_due_reminders WHERE tab_id=$1)", a.TabID).Scan(&exists); err != nil || exists {
		t.Fatalf("reversed debt retained the old reminder: %v %v", exists, err)
	}
	for locale, word := range map[string]string{"en": "reminder was cancelled", "fa": "یادآوری", "ps": "یادونه"} {
		page, err := f.svc.listInbox(ctx, f.acctA, locale, 0, nil)
		if err != nil || len(page.Items) == 0 || !strings.Contains(page.Items[0].Body, word) {
			t.Fatalf("silent reminder cancellation: %+v %v", page, err)
		}
	}
}

func TestCorrectionSameShopWithdrawalAfterStaffDeparture(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, loss := range []string{"demoted", "removed", "deleted"} {
		for _, correction := range []bool{true, false} {
			a, b := settlementParties(t, f)
			e := acceptedRemovalEntry(t, f, a, b, "a_to_b", "5")
			acceptedRemovalEntry(t, f, a, b, "b_to_a", "5")
			id := seedAccount(t, f.pool, uuid.NewString()+"@example.com", "Staff")
			seedMember(t, f.pool, f.vaultA, id, "editor")
			staff, err := f.svc.PartyByAccount(ctx, a.TabID, id)
			if err != nil {
				t.Fatal(err)
			}
			in := correctionFor(e)
			act := func(p Party, action string) error {
				body := vote(in.RequestID, action)
				if action == "request" {
					body = in
				}
				var err error
				if correction {
					_, err = f.svc.Correction(ctx, p, e.ID, body)
				} else {
					_, err = f.svc.Removal(ctx, p, e.ID, body.RemovalInput)
				}
				return err
			}
			if err = act(staff, "request"); err != nil {
				t.Fatal(err)
			}
			if loss == "demoted" {
				mustRemovalSQL(t, f, "UPDATE vault_members SET role='viewer' WHERE account_id=$1", id)
			} else {
				mustRemovalSQL(t, f, "DELETE FROM vault_members WHERE account_id=$1", id)
				if loss == "deleted" {
					mustRemovalSQL(t, f, "DELETE FROM accounts WHERE id=$1", id)
				}
			}
			if status, code, _ := mapServiceError(act(b, "approve")); status != 409 || code != "proposal_requester_unavailable" {
				t.Fatalf("%s: inaccurate refusal %d %s", loss, status, code)
			}
			if act(staff, "withdraw") == nil || act(b, "withdraw") == nil {
				t.Fatal("unauthorized withdrawal")
			}
			for range 2 {
				if err = act(a, "withdraw"); err != nil {
					t.Fatal(err)
				}
			}
			var correct bool
			if err = f.pool.QueryRow(ctx, `SELECT requester_account_id=$2 AND withdrawn_by_account_id=$3
			 FROM tab_entry_proposal_ends WHERE id=$1`, in.RequestID, id, f.acctA).Scan(&correct); err != nil || !correct {
				t.Fatalf("wrong withdrawal attribution: %v %v", correct, err)
			}
			if _, err = f.svc.Settle(ctx, b, SettleInput{ID: uuid.NewString(), ExpectedRev: currentSettlementRev(t, f, a)}); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestCorrectionMigrationTimeoutAndRetry(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	mustRemovalSQL(t, f, `DROP TRIGGER end_closed_tab_proposals ON tabs;
	 DROP FUNCTION end_closed_tab_proposals(), end_tab_proposals(uuid,uuid,bigint,uuid);
	 DROP TABLE tab_entry_proposal_ends;
	 ALTER TABLE tab_entries DROP COLUMN correction_request_id, DROP COLUMN replaces_entry_id, DROP COLUMN replaced_by_entry_id;
	 ALTER TABLE tab_entry_removal_requests DROP COLUMN replacement, DROP COLUMN decider_member_role, DROP COLUMN reversal_id, DROP COLUMN replacement_id;
	 ALTER TABLE tab_notifications DROP COLUMN proposed_minor, DROP COLUMN proposed_direction, DROP COLUMN reminder_ended;
	 DROP INDEX cashbook_current_shared_tally;
	 DELETE FROM schema_migrations WHERE name='159_tab_corrections.sql'`)
	writer, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Rollback(ctx)
	if _, err = writer.Exec(ctx, "LOCK TABLE tabs IN ROW EXCLUSIVE MODE"); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- db.Migrate(ctx, f.pool) }()
	// Wait for the migrator to queue on tabs. The old writer must still
	// be able to take its next lock without waiting behind migration 159.
	for {
		var waiting bool
		if err = writer.QueryRow(ctx, "SELECT EXISTS(SELECT FROM pg_locks WHERE relation='tabs'::regclass AND NOT granted)").Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		select {
		case err = <-done:
			t.Fatalf("migration did not wait for writer: %v", err)
		case <-time.After(20 * time.Millisecond):
		}
	}
	if _, err = writer.Exec(ctx, "LOCK TABLE tab_entries IN ROW EXCLUSIVE MODE NOWAIT"); err != nil {
		t.Fatal(err)
	}
	var pgErr *pgconn.PgError
	if err = <-done; !errors.As(err, &pgErr) || pgErr.Code != "55P03" {
		t.Fatalf("wanted bounded lock timeout, got %v", err)
	}
	if err = writer.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	var clean bool
	if err = f.pool.QueryRow(ctx, `SELECT to_regclass('tab_entry_proposal_ends') IS NULL AND
	 NOT EXISTS(SELECT FROM schema_migrations WHERE name='159_tab_corrections.sql')`).Scan(&clean); err != nil || !clean {
		t.Fatalf("partial migration: %v %v", clean, err)
	}
	if err = db.Migrate(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	if _, err = f.pool.Exec(ctx, "SELECT correction_request_id FROM tab_entries LIMIT 0"); err != nil {
		t.Fatal(err)
	}
}
