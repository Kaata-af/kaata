package tabs

import (
	"bytes"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	syncapi "github.com/matee/kaata-backend/internal/sync"
)

func correctionMedia(t *testing.T, f *tabFixture, method, actor, vault, path string, body string) (int, string) {
	t.Helper()
	r := chi.NewRouter()
	r.Use(auth.RequireSession(testJWTSecret))
	h := syncapi.NewHandler(syncapi.NewService(f.pool))
	defer h.CloseHistory()
	r.Post("/{vault_id}/query", h.TallyAttachments)
	r.HandleFunc("/{vault_id}/{scope}/{entry_id}/{attachment_id}", h.TallyAttachments)
	req := httptest.NewRequest(method, "/"+vault+"/"+path, bytes.NewReader([]byte(body)))
	token, err := auth.SignSession(testJWTSecret, actor, uuid.NewString(), "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec.Code, rec.Body.String()
}

func bindCorrectionParties(t *testing.T, f *tabFixture, tabID string) (string, string) {
	ra, rb := uuid.NewString(), uuid.NewString()
	mustRemovalSQL(t, f, `UPDATE tab_parties SET relationship_id=$2,history_order=nextval('tab_party_history_order_seq'),linked_at_ms=1 WHERE tab_id=$1 AND role='a'`, tabID, ra)
	mustRemovalSQL(t, f, `UPDATE tab_parties SET relationship_id=$2,history_order=nextval('tab_party_history_order_seq'),linked_at_ms=1 WHERE tab_id=$1 AND role='b'`, tabID, rb)
	return ra, rb
}

func TestCorrectionKeepsOriginalFileAndStockSide(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, side := range []string{"a", "b"} {
		writer, peer := settlementParties(t, f)
		bindCorrectionParties(t, f, writer.TabID)
		if side == "b" {
			writer, peer = peer, writer
		}
		e := acceptedRemovalEntry(t, f, writer, peer, "a_to_b", "5000")
		addPhoto := func(vault, owner string) string {
			id := uuid.NewString()
			mustRemovalSQL(t, f, `INSERT INTO tally_attachments(id,entry_id,shared_entry_id,vault_id,uploader_id,content_type,byte_size,media)
			 VALUES($1,$2,$2,$3,$4,'image/jpeg',3,'pic')`, id, e.ID, vault, owner)
			return id
		}
		photo := addPhoto(*writer.VaultID, writer.ActorAccountID)
		check := func(p Party, id string, status int) {
			t.Helper()
			code, body := correctionMedia(t, f, "DELETE", p.ActorAccountID, *p.VaultID, "shared/"+e.ID+"/"+id, "")
			if code != status {
				t.Fatal(code, body)
			}
		}
		check(peer, photo, 403)
		for i := 0; i < 2; i++ {
			in := CorrectionInput{RemovalInput{"request", uuid.NewString(), &e.Rev}, &Replacement{e.Amount, e.Direction, e.OccurredAtMS - 86400000, e.Note}}
			if _, err := f.svc.Correction(ctx, peer, e.ID, in); err != nil {
				t.Fatal(err)
			}
			out, err := f.svc.Correction(ctx, writer, e.ID, vote(in.RequestID, "approve"))
			if err != nil {
				t.Fatal(err)
			}
			e = out.Entries[2]
			if e.CreatedBy != writer.Role || e.AuthorAccountID == nil || *e.AuthorAccountID != peer.ActorAccountID ||
				e.ReviewerAccountID == nil || *e.ReviewerAccountID != writer.ActorAccountID {
				t.Fatal(e)
			}
			check(peer, photo, 403)
			code, body := correctionMedia(t, f, "POST", writer.ActorAccountID, *writer.VaultID, "query", fmt.Sprintf(`{"shared_ids":[%q]}`, e.ID))
			if code != 200 || !strings.Contains(body, `"can_delete":true`) || !strings.Contains(body, `"writable_shared_ids":["`+e.ID) {
				t.Fatal(code, body)
			}
		}
		// A legacy row uploaded from a different book cannot be deleted,
		// even by the current writing side with full edit permissions.
		foreign := addPhoto(*peer.VaultID, peer.ActorAccountID)
		check(writer, foreign, 403)
		check(writer, photo, 204)
	}
}

func TestCorrectionLegacySettlementCanEnd(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, action := range []string{"decline", "withdraw"} {
		a, b := settlementParties(t, f)
		e := acceptedRemovalEntry(t, f, a, b, "a_to_b", "100")
		acceptedRemovalEntry(t, f, a, b, "b_to_a", "100")
		in := correctionFor(e)
		req, err := f.svc.Correction(ctx, a, e.ID, in)
		if err != nil {
			t.Fatal(err)
		}
		mustRemovalSQL(t, f, `INSERT INTO tab_settlements(id,tab_id,rev,through_seq,settled_at_ms,created_by,actor_account_id,actor_name,actor_member_role,semantics_version)
		 VALUES(gen_random_uuid(),$1,$2,2,1,'a',$3,'x','account','tally-zero-settlement-v1')`, a.TabID, req.Tab.Rev+1, f.acctA)
		mustRemovalSQL(t, f, `UPDATE tabs SET rev=rev+1 WHERE id=$1`, a.TabID)
		if _, err = f.svc.Correction(ctx, b, e.ID, vote(in.RequestID, "approve")); !errors.Is(err, ErrSettledRecord) {
			t.Fatal(err)
		}
		who := b
		if action == "withdraw" {
			who = a
		}
		out, err := f.svc.Correction(ctx, who, e.ID, vote(in.RequestID, action))
		if err != nil || out.Entry.Proposal != nil || out.Tab.Balance["a"] != "0" {
			t.Fatal(out, err)
		}
		acceptedRemovalEntry(t, f, a, b, "a_to_b", "5")
		acceptedRemovalEntry(t, f, a, b, "b_to_a", "5")
		if _, err = f.svc.Settle(ctx, a, SettleInput{uuid.NewString(), currentSettlementRev(t, f, a)}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCorrectionCashPrivateToInitiator(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	rev := 0
	mark := func(p Party, e Entry) {
		rev++
		mustRemovalSQL(t, f, `INSERT INTO cashbook_records(vault_id,revision,base_revision,kind,id,data,mutation_id)
		 VALUES($1,$3,0,'shared',$2,'{"cash":true}',gen_random_uuid())`, *p.VaultID, e.ID, rev)
	}
	for _, mode := range []string{"review", "notify", "notify_one_way"} {
		a, b, _ := changeParties(t, f, mode)
		for _, writer := range []Party{a, b} {
			if mode == "notify_one_way" && writer.Role == "b" {
				continue
			}
			peer := b
			if writer.Role == "b" {
				peer = a
			}
			entry := func() Entry {
				if mode == "review" {
					return acceptedRemovalEntry(t, f, writer, peer, "a_to_b", "10")
				}
				return f.append(t, writer, "a_to_b", "10", 1790000000010).Entry
			}
			change := func(e Entry) CorrectionInput {
				if mode == "review" {
					return correctionFor(e)
				}
				return directFor(e, "replace")
			}
			e := entry()
			mark(writer, e)
			if _, err := f.svc.Correction(ctx, writer, e.ID, change(e)); !errors.Is(err, ErrCorrectionCash) {
				t.Fatal(mode, err)
			}
			e = entry()
			mark(peer, e)
			in := change(e)
			if _, err := f.svc.Correction(ctx, writer, e.ID, in); err != nil {
				t.Fatal(mode, err)
			}
			if mode == "review" {
				mark(writer, e)
				if _, err := f.svc.Correction(ctx, peer, e.ID, vote(in.RequestID, "approve")); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}

func TestCorrectionCreditPrivateHTTP(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	f.svc.SetCreditBalanceReader(syncapi.CreditBalance)
	a, b := settlementParties(t, f.tabFixture)
	ra, _ := bindCorrectionParties(t, f.tabFixture, a.TabID)
	e := acceptedRemovalEntry(t, f.tabFixture, a, b, "a_to_b", "10")
	editor := seedAccount(t, f.pool, uuid.NewString()+"@example.com", "Editor")
	seedMember(t, f.pool, f.vaultA, editor, "editor")
	p, err := f.svc.PartyByAccount(ctx, a.TabID, editor)
	if err != nil {
		t.Fatal(err)
	}
	mustRemovalSQL(t, f.tabFixture, `INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,mode,restrict_editors,updated_at_ms) VALUES($1,$2,10000,'clerk_block',true,1)`, f.vaultA, ra)
	in := CorrectionInput{RemovalInput{"request", uuid.NewString(), &e.Rev}, &Replacement{"500", "a_to_b", e.OccurredAtMS, nil}}

	post := func(account string, change CorrectionInput, want string) {
		t.Helper()
		got := recordingHTTP(t, f, "POST", "/v1/tabs/"+a.TabID+"/entries/"+e.ID+"/correction", "Bearer "+f.jwtFor(t, account), change, true)
		if got.status != 409 || got.json(t)["error_code"] != want {
			t.Fatal(got.status, got.body)
		}
	}
	post(editor, in, "credit_limit_exceeded")
	mustRemovalSQL(t, f.tabFixture, "UPDATE customer_credit_limits SET max_collect_minor=60000 WHERE relationship_id=$1", ra)
	if _, err := f.svc.Correction(ctx, p, e.ID, in); err != nil {
		t.Fatal(err)
	}
	mustRemovalSQL(t, f.tabFixture, "UPDATE customer_credit_limits SET max_collect_minor=10000 WHERE relationship_id=$1", ra)
	post(f.acctB, vote(in.RequestID, "approve"), "proposal_requester_unavailable")
}

// An invitation was cancelled before anybody used it. The second one is accepted.
func TestCancelledEmptyInvitationDoesNotFreezeOpening(t *testing.T) {
	for _, mode := range []string{"review", "notify", "notify_one_way"} {
		t.Run(mode, func(t *testing.T) {
			f := newTabFixture(t)
			f.svc.SetCreditBalanceReader(syncapi.CreditBalance)
			ctx := t.Context()
			ra, rb := uuid.NewString(), uuid.NewString()
			first, err := f.svc.Create(ctx, CreateInput{Currency: "AFN", RecordingMode: mode, Label: "A", AccountID: &f.acctA, VaultID: &f.vaultA, RelationshipID: &ra,
				Opening: &OpeningInput{Direction: "a_to_b", Amount: "500", OccurredAtMS: 1790000000000}})
			if err != nil {
				t.Fatal(err)
			}
			pa, err := f.svc.PartyByAccount(ctx, first.Tab.ID, f.acctA)
			if err != nil {
				t.Fatal(err)
			}
			gone, err := f.svc.CancelInvitation(ctx, pa)
			if err != nil {
				t.Fatal(err)
			}
			next, err := f.svc.Create(ctx, CreateInput{Currency: "AFN", RecordingMode: mode, Label: "A", AccountID: &f.acctA, VaultID: &f.vaultA, RelationshipID: &ra,
				Opening: &OpeningInput{Direction: "a_to_b", Amount: "500", OccurredAtMS: 1790000000000}, ExpectedPreviousTabID: &first.Tab.ID, ExpectedPreviousRev: &gone.Tab.Rev})
			if err != nil {
				t.Fatal(err)
			}
			joined, err := f.svc.Join(ctx, f.party(t, next.InviteToken, next.Tab.ID), JoinInput{Label: "B", AccountID: &f.acctB, VaultID: &f.vaultB, RelationshipID: &rb})
			if err != nil {
				t.Fatal(err)
			}
			a, _ := f.svc.PartyByAccount(ctx, next.Tab.ID, f.acctA)
			b, _ := f.svc.PartyByAccount(ctx, next.Tab.ID, f.acctB)
			e := joined.Entries[0]

			if _, err = f.svc.Correction(ctx, pa, first.Entries[0].ID, directFor(first.Entries[0], "replace")); !errors.Is(err, ErrTabClosed) {
				t.Fatal(err)
			}
			out, err := f.svc.Correction(ctx, a, e.ID, directFor(e, "replace"))
			if err != nil {
				t.Fatal(err)
			}
			e = out.Entries[2]
			if mode == "review" {
				e = mustAcceptRemoval(t, f, b, e)
				in := correctionFor(e)
				in.Replacement.Amount = "300"
				if _, err := f.svc.Correction(ctx, b, e.ID, in); err != nil {
					t.Fatal(err)
				}
				out, err = f.svc.Correction(ctx, a, e.ID, vote(in.RequestID, "approve"))
				if err != nil {
					t.Fatal(err)
				}
				e = out.Entries[2]
				pending := requestRemoval(t, f, a, e)
				if _, err = f.svc.Removal(ctx, b, e.ID, vote(*pending.RemovalRequestID, "approve").RemovalInput); err != nil {
					t.Fatal(err)
				}
			} else if _, err = f.svc.Correction(ctx, a, e.ID, directFor(e, "remove")); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestWithdrawCarriedOpeningAfterJoin(t *testing.T) {
	for _, path := range []string{"open", "closed", "legacy"} {
		t.Run(path, func(t *testing.T) {
			f := newCheckpointCreditFixture(t)
			ctx := t.Context()
			e := f.current.Entries[0]
			closeBook := func() {
				if _, err := f.svc.Close(ctx, f.a); err != nil {
					t.Fatal(err)
				}
			}
			if path != "open" {
				closeBook()
			}
			if path == "legacy" {
				if _, err := f.svc.Void(ctx, f.a, e.ID); err != nil {
					t.Fatal(err)
				}
			} else {
				if _, err := f.svc.Correction(ctx, f.a, e.ID, directFor(e, "remove")); err != nil {
					t.Fatal(err)
				}
			}
			if path == "open" {
				closeBook()
			}
			if f.balance(t, f.vaultA, f.relA) != 30000 || f.balance(t, f.vaultB, f.relB) != -30000 {
				t.Fatal("lost original balance")
			}
			old, err := f.svc.PartyByAccount(ctx, f.old.Tab.ID, f.acctA)
			if err != nil {
				t.Fatal(err)
			}
			rev := currentSettlementRev(t, f.tabFixture, f.a)
			if _, err = f.svc.Create(ctx, CreateInput{Currency: "AFN", Label: "third", AccountID: &f.acctA, VaultID: &f.vaultA, RelationshipID: &f.relA,
				Opening:               &OpeningInput{Direction: "a_to_b", Amount: "300", OccurredAtMS: 300},
				ExpectedPreviousTabID: &f.current.Tab.ID, ExpectedPreviousRev: &rev,
				ExpectedHistoryRevisions: map[string]int64{old.TabID: currentSettlementRev(t, f.tabFixture, old), f.current.Tab.ID: rev}}); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestInvitationOnlyCurrentTalliesReachPeer(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, mode := range []string{"review", "notify", "notify_one_way"} {
		created, err := f.svc.Create(ctx, CreateInput{Currency: "AFN", RecordingMode: mode, Label: "A", AccountID: &f.acctA, VaultID: &f.vaultA,
			Opening: &OpeningInput{Direction: "a_to_b", Amount: "5000", Note: str("wrong customer"), OccurredAtMS: 1790000000000}})
		if err != nil {
			t.Fatal(err)
		}
		a, err := f.svc.PartyByAccount(ctx, created.Tab.ID, f.acctA)
		if err != nil {
			t.Fatal(err)
		}
		e := created.Entries[0]
		if mode == "review" {
			in := directFor(e, "replace")
			in.Replacement = &Replacement{"500", "a_to_b", e.OccurredAtMS, nil}
			out, err := f.svc.Correction(ctx, a, e.ID, in)
			if err != nil || len(out.Entries) != 3 {
				t.Fatal(out, err)
			}
			e = out.Entries[2]
		}
		ordinary := f.append(t, a, "a_to_b", "8000", 1790000000001).Entry
		in := directFor(ordinary, "replace")
		in.Replacement = &Replacement{"20", "a_to_b", ordinary.OccurredAtMS, nil}
		out, err := f.svc.Correction(ctx, a, ordinary.ID, in)
		if err != nil {
			t.Fatal(mode, err)
		}
		if _, err = f.svc.Void(ctx, a, out.Entries[2].ID); err != nil {
			t.Fatal(mode, err)
		}
		removed := f.append(t, a, "a_to_b", "6000", 1790000000002).Entry
		if _, err = f.svc.Correction(ctx, a, removed.ID, directFor(removed, "remove")); err != nil {
			t.Fatal(err)
		}
		// A legacy withdrawal has no privacy marker. The invitation
		// preview must be safe even before the first Join attaches one.
		mustRemovalSQL(t, f, "UPDATE tab_entries SET invitation_private=NULL WHERE tab_id=$1 AND id=$2", a.TabID, removed.ID)
		preview, err := f.svc.Get(ctx, f.party(t, created.InviteToken, a.TabID), 0)
		if err != nil || len(preview.Entries) != 1 || preview.Entries[0].ID != e.ID {
			t.Fatal(preview, err)
		}
		got, err := f.svc.Join(ctx, f.party(t, created.InviteToken, a.TabID), JoinInput{Label: "B", AccountID: &f.acctB, VaultID: &f.vaultB})
		if err != nil {
			t.Fatal(err)
		}
		check := func(response TabResponse) {
			t.Helper()
			if len(response.Entries) != 1 || response.Entries[0].ID != e.ID || response.Entries[0].ReplacesEntryID != nil || response.Tab.Balance["a"] != e.Amount {
				t.Fatal(mode, response)
			}
			if mode == "review" && (response.Entries[0].Note != nil || e.Amount != "500") {
				t.Fatal(response)
			}
		}
		check(got)
		b, err := f.svc.PartyByAccount(ctx, a.TabID, f.acctB)
		if err != nil {
			t.Fatal(err)
		}
		for _, after := range []int64{0, e.Rev - 1} {
			pulled, err := f.svc.Get(ctx, b, after)
			if err != nil {
				t.Fatal(err)
			}
			check(pulled)
		}
		author, err := f.svc.Get(ctx, a, created.Tab.Rev)
		if err != nil || len(author.Entries) < 6 || author.Tab.Balance["a"] != e.Amount {
			t.Fatal(author, err)
		}
		if mode == "review" && (author.Entries[0].VoidedByEntryID == nil || author.Entries[0].Note == nil || *author.Entries[0].Note != "wrong customer") {
			t.Fatal(author)
		}
		page, err := f.svc.listInbox(ctx, f.acctB, "en", 0, nil)
		if err != nil {
			t.Fatal(err)
		}
		count := 0
		for _, notice := range page.Items {
			if notice.TabID != a.TabID {
				continue
			}
			count++
			if notice.EntryID != e.ID || notice.Kind != "entry_created" || strings.Contains(notice.Body, "instead") || (mode == "review" && strings.Contains(notice.Body, "5000")) {
				t.Fatal(notice)
			}
		}
		if count != 1 {
			t.Fatal(mode, page)
		}
		if mode == "review" {
			for range 2 {
				accepted, err := f.svc.Accept(ctx, b, e.ID)
				if err != nil || accepted.Entry.ReplacesEntryID != nil {
					t.Fatal(accepted, err)
				}
			}
			if _, err := f.svc.Accept(ctx, b, removed.ID); !errors.Is(err, ErrEntryNotFound) {
				t.Fatal("private row visible to old review route", err)
			}
		}
	}
}

func TestReplacedPendingNoticesRead(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	a, b := settlementParties(t, f)
	e := f.append(t, a, "a_to_b", "100", 1790000000000).Entry
	for _, amount := range []string{"110", "120", "130"} {
		in := directFor(e, "replace")
		in.Replacement = &Replacement{amount, "a_to_b", e.OccurredAtMS, nil}
		out, err := f.svc.Correction(ctx, a, e.ID, in)
		if err != nil {
			t.Fatal(err)
		}
		e = out.Entries[2]
	}
	if _, err := f.svc.Accept(ctx, b, e.ID); err != nil {
		t.Fatal(err)
	}
	page, err := f.svc.listInbox(ctx, f.acctB, "en", 0, nil)
	if err != nil {
		t.Fatal(err)
	}

	if page.Unread != 0 || len(page.Items) != 4 {
		t.Fatal(page)
	}
	for _, i := range page.Items {
		if !i.Read || strings.Contains(i.Body, "Accept or reject") {
			t.Fatal(i)
		}
	}
}

func TestInvitationPrivateVersionsExcludedFromWebAndLiveStatement(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	user, rel, device := uuid.NewString(), uuid.NewString(), uuid.NewString()
	mustRemovalSQL(t, f, `INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,target_id,relationship_id,event_type,payload,server_seq)
	 VALUES(gen_random_uuid(),$1,200,0,$2,$2,$3,$4,$5,'person_added',jsonb_build_object('user_id',$4::uuid,'name','Customer'),1)`,
		f.vaultB, device, f.acctB, user, rel)
	created, err := f.svc.Create(ctx, CreateInput{Currency: "AFN", Label: "A", AccountID: &f.acctA, VaultID: &f.vaultA,
		Opening: &OpeningInput{Direction: "a_to_b", Amount: "5000", Note: str("private note"), OccurredAtMS: 1790000000000}})
	if err != nil {
		t.Fatal(err)
	}
	a, err := f.svc.PartyByAccount(ctx, created.Tab.ID, f.acctA)
	if err != nil {
		t.Fatal(err)
	}
	in := directFor(created.Entries[0], "replace")
	in.Replacement = &Replacement{"500", "a_to_b", 1700000000000, nil}
	if _, err = f.svc.Correction(ctx, a, created.Entries[0].ID, in); err != nil {
		t.Fatal(err)
	}
	gone := f.append(t, a, "a_to_b", "1234", 1790000000001).Entry
	if _, err = f.svc.Void(ctx, a, gone.ID); err != nil {
		t.Fatal(err)
	}
	joined, err := f.svc.Join(ctx, f.party(t, created.InviteToken, a.TabID), JoinInput{
		Label: "B", AccountID: &f.acctB, VaultID: &f.vaultB, RelationshipID: &rel})
	if err != nil || len(joined.Entries) != 1 {
		t.Fatal(joined, err)
	}
	b, err := f.svc.PartyByAccount(ctx, a.TabID, f.acctB)
	if err != nil {
		t.Fatal(err)
	}
	mustAcceptRemoval(t, f, b, joined.Entries[0])
	view, err := syncapi.NewService(f.pool).WebLedger(ctx, f.acctB, uuid.NewString(), f.vaultB)
	if err != nil || len(view.People) != 1 || view.People[0].LastEntryAt == nil ||
		*view.People[0].LastEntryAt != in.Replacement.OccurredAtMS {
		t.Fatal("a hidden draft changed the last entry date", view, err)
	}
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	statement, err := syncapi.ReadLiveStatement(ctx, tx, f.vaultB, rel, user, true)
	if err != nil || len(statement.Entries) != 1 || statement.Entries[0].Note != nil ||
		statement.Entries[0].Date != in.Replacement.OccurredAtMS || statement.Entries[0].Amount != "500.00" {
		t.Fatal(statement, err)
	}
}
