package tabs

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/credit"
	syncapi "github.com/matee/kaata-backend/internal/sync"
)

func changeParties(t *testing.T, f *tabFixture, mode string) (Party, Party, Entry) {
	t.Helper()
	ctx := t.Context()
	created, err := f.svc.Create(ctx, CreateInput{Currency: "AFN", RecordingMode: mode, Label: "A", AccountID: &f.acctA, VaultID: &f.vaultA,
		Opening: &OpeningInput{Direction: "a_to_b", Amount: "100", OccurredAtMS: 1790000000000}})
	if err != nil {
		t.Fatal(err)
	}
	id := created.Tab.ID
	joined, err := f.svc.Join(ctx, f.party(t, created.InviteToken, id), JoinInput{Label: "B", AccountID: &f.acctB, VaultID: &f.vaultB})
	if err != nil {
		t.Fatal(err)
	}
	a, err := f.svc.PartyByAccount(ctx, id, f.acctA)
	if err != nil {
		t.Fatal(err)
	}
	b, err := f.svc.PartyByAccount(ctx, id, f.acctB)
	if err != nil {
		t.Fatal(err)
	}
	return a, b, joined.Entries[0]
}

func directFor(e Entry, action string) CorrectionInput {
	in := correctionFor(e)
	in.Action = action
	if action == "remove" {
		in.Replacement = nil
	}
	return in
}

func TestOpeningChangesReview(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	a, b, e := changeParties(t, f, "review")
	edit := directFor(e, "replace")
	if _, err := f.svc.Correction(ctx, b, e.ID, edit); !errors.Is(err, ErrNotAuthor) {
		t.Fatal(err)
	}
	result, err := f.svc.Correction(ctx, a, e.ID, edit)
	if err != nil || len(result.Entries) != 3 || result.Tab.PendingBalance["a"] != "-120.35" || result.Tab.ConfirmedBalance["a"] != "0" {
		t.Fatalf("pending edit: %+v %v", result, err)
	}
	next := result.Entries[2]
	if next.Kind != "opening" || next.Status != "pending" || next.ReplacesEntryID == nil || *next.ReplacesEntryID != e.ID {
		t.Fatal(next)
	}
	if _, err := f.svc.Accept(ctx, b, e.ID); err == nil {
		t.Fatal("stale review accepted")
	}
	e = mustAcceptRemoval(t, f, b, next)
	if _, err = f.svc.Correction(ctx, a, e.ID, directFor(e, "remove")); !errors.Is(err, ErrReviewFinal) {
		t.Fatal(err)
	}
	in := correctionFor(e)
	in.Replacement.Amount = "50"
	in.Replacement.Direction = "a_to_b"
	req, err := f.svc.Correction(ctx, b, e.ID, in)
	if err != nil || req.Entry.Proposal == nil || req.Tab.Balance["a"] != "-120.35" {
		t.Fatal(req, err)
	}
	out, err := f.svc.Correction(ctx, a, e.ID, vote(in.RequestID, "approve"))
	if err != nil || len(out.Entries) != 3 || out.Tab.ConfirmedBalance["a"] != "50" || out.Entries[2].Kind != "opening" {
		t.Fatal(out, err)
	}
	e = out.Entries[2]
	for _, decision := range []string{"withdraw", "decline", "approve"} {
		r := RemovalInput{"request", uuid.NewString(), &e.Rev}
		asked, err := f.svc.Removal(ctx, a, e.ID, r)
		if err != nil || asked.Entry.Proposal == nil || asked.Entry.Proposal.Kind != "removal" || asked.Entry.RemovalState == nil || asked.Tab.Balance["a"] != "50" {
			t.Fatal(asked, err)
		}
		voter := b
		if decision == "withdraw" {
			voter = a
		}
		v := vote(r.RequestID, decision).RemovalInput
		res, err := f.svc.Removal(ctx, voter, e.ID, v)
		if err != nil || res.Entry.Proposal != nil {
			t.Fatal(res, err)
		}
		again, err := f.svc.Removal(ctx, voter, e.ID, v)
		if err != nil || !reflect.DeepEqual(again, res) {
			t.Fatal(again, err)
		}
		e = res.Entry
		if decision == "approve" && (res.Tab.Balance["a"] != "0" || res.Entry.VoidedByEntryID == nil) {
			t.Fatal(res)
		}
	}
}

func TestDirectTallyNotify(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, mode := range []string{"notify", "notify_one_way"} {
		a, b, opening := changeParties(t, f, mode)
		rows := []Entry{opening, f.append(t, a, "a_to_b", "50", 1790000000010).Entry}
		if mode == "notify" {
			rows = append(rows, f.append(t, b, "b_to_a", "13", 1790000000020).Entry)
		}
		for _, e := range rows {
			writer, reader := a, b
			edit := directFor(e, "replace")
			if e.CreatedBy == "b" {
				writer, reader = b, a
			}
			want := ErrWrittenByOtherSide
			if mode == "notify_one_way" {
				want = ErrOneWayReadOnly
			}
			for _, action := range []string{"replace", "remove"} {
				if _, err := f.svc.Correction(ctx, reader, e.ID, directFor(e, action)); !errors.Is(err, want) {
					t.Fatalf("%s %s: %v", mode, action, err)
				}
			}
			old := directFor(e, "replace")
			*old.ExpectedRev += 1
			if _, err := f.svc.Correction(ctx, writer, e.ID, old); !errors.Is(err, ErrStaleReview) {
				t.Fatal(err)
			}
			out, err := f.svc.Correction(ctx, writer, e.ID, edit)
			if err != nil || len(out.Entries) != 3 || out.Tab.ConfirmedBalance["a"] != "0" || out.Tab.PendingBalance["a"] != "0" {
				t.Fatal(mode, out, err)
			}
			next := out.Entries[2]
			assertNoReview(t, next)
			if next.Kind != e.Kind || next.Status != "recorded" || next.Amount != "120.35" || next.CreatedBy != writer.Role || *next.Note != "corrected note" || next.OccurredAtMS != edit.Replacement.OccurredAtMS {
				t.Fatal(next)
			}
			replay, err := f.svc.Correction(ctx, writer, e.ID, edit)
			if err != nil || !reflect.DeepEqual(out, replay) {
				t.Fatal(err, replay)
			}
			page, err := f.svc.listInbox(ctx, reader.ActorAccountID, "en", 0, nil)
			if err != nil || len(page.Items) == 0 || page.Items[0].EntryID != next.ID || !strings.Contains(page.Items[0].Body, "120.35 AFN") || !strings.Contains(page.Items[0].Body, "instead of") {
				t.Fatal(page, err)
			}
			edit.Replacement.Amount = "123"
			if _, err = f.svc.Correction(ctx, writer, e.ID, edit); !errors.Is(err, ErrCorrectionConflict) {
				t.Fatal(err)
			}
			rm := directFor(next, "remove")
			deleted, err := f.svc.Correction(ctx, writer, next.ID, rm)
			if err != nil || len(deleted.Entries) != 2 || deleted.Entry.VoidedByEntryID == nil {
				t.Fatal(deleted, err)
			}
			if again, err := f.svc.Correction(ctx, writer, next.ID, rm); err != nil || !reflect.DeepEqual(again, deleted) {
				t.Fatal(again, err)
			}
			page, err = f.svc.listInbox(ctx, reader.ActorAccountID, "en", 0, nil)
			if err != nil || len(page.Items) == 0 || page.Items[0].Kind != "entry_voided" {
				t.Fatal(page, err)
			}
		}
		full, err := f.svc.Get(ctx, b, 0)
		if err != nil || len(full.Entries) != 4*len(rows) || full.Tab.RecordedBalance["a"] != "0" || full.Tab.Balance["b"] != "0" {
			t.Fatal(full, err)
		}
	}
}

func TestOpeningChangesRaceReview(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, action := range []string{"remove", "replace"} {
		a, b, e := changeParties(t, f, "review")
		in := directFor(e, action)
		done := make(chan error, 1)
		go func() {
			_, err := f.svc.Accept(ctx, b, e.ID, e.Rev)
			done <- err
		}()
		_, editErr := f.svc.Correction(ctx, a, e.ID, in)
		acceptErr := <-done
		if (editErr == nil) == (acceptErr == nil) {
			t.Fatalf("edit=%v accept=%v", editErr, acceptErr)
		}
		after, err := f.svc.Get(ctx, b, 0)
		if err != nil || (acceptErr == nil && (len(after.Entries) != 1 || after.Tab.ConfirmedBalance["a"] != "100")) ||
			(editErr == nil && (after.Entries[0].VoidedByEntryID == nil || after.Tab.ConfirmedBalance["a"] != "0")) {
			t.Fatal(after, err)
		}
	}
}

func TestOpeningChangesRelinked(t *testing.T) {
	f := newCheckpointCreditFixture(t)
	e := f.current.Entries[0]
	for _, action := range []string{"replace", "request"} {
		if action == "request" {
			e = mustAcceptRemoval(t, f.tabFixture, f.b, e)
		}
		in := directFor(e, action)
		if in.Replacement != nil {
			in.Replacement.OccurredAtMS = 201
		}
		if _, err := f.svc.Correction(t.Context(), f.a, e.ID, in); !errors.Is(err, ErrRecordedHistoryFinal) {
			t.Fatal(action, err)
		}
	}
	if _, err := f.svc.Removal(t.Context(), f.a, e.ID, correctionFor(e).RemovalInput); !errors.Is(err, ErrRecordedHistoryFinal) {
		t.Fatal(err)
	}
}

func TestOpeningChangesGroupCredit(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	in := groupInput(t, f, "notify_one_way")
	created, err := f.svc.CreateGroup(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	joined, err := f.svc.JoinGroup(ctx, created.Group.ID, joinGroupInput(f, in))
	if err != nil {
		t.Fatal(err)
	}
	editor := seedAccount(t, f.pool, uuid.NewString()+"@example.com", "Editor")
	seedMember(t, f.pool, f.vaultA, editor, "editor")
	mustRemovalSQL(t, f, `INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,max_pay_minor,mode,restrict_editors,updated_at_ms) VALUES($1,$2,10000,10000,'clerk_block',true,1)`, f.vaultA, in.RelationshipID)
	for _, leg := range joined.Tabs {
		if leg.Tab.Currency != "AFN" {
			continue
		}
		p, err := f.svc.PartyByAccount(ctx, leg.Tab.ID, editor)
		if err != nil {
			t.Fatal(err)
		}
		e := leg.Entries[0]
		edit := directFor(e, "replace")
		edit.Replacement.OccurredAtMS = 101
		if _, err := f.svc.Correction(ctx, p, e.ID, edit); !errors.Is(err, credit.ErrLimit) {
			t.Fatalf("expected credit refusal: %v", err)
		}
		edit.Replacement.Amount = "99.99"
		out, err := f.svc.Correction(ctx, p, e.ID, edit)
		if err != nil || out.Tab.RecordedBalance["a"] != "-99.99" || readPrivateCreditBalance(t, f, in.RelationshipID) != -9999 {
			t.Fatal(out, err)
		}
		if _, err = f.svc.Correction(ctx, p, out.Entries[2].ID, directFor(out.Entries[2], "remove")); err != nil {
			t.Fatal(err)
		}
	}
	got, err := f.svc.GetGroup(ctx, created.Group.ID, f.acctA, "")
	if err != nil || len(got.Tabs) != 2 || readPrivateCreditBalance(t, f, in.RelationshipID) != 0 {
		t.Fatal("deleted opening resurrected private entries", err)
	}
	for _, leg := range got.Tabs {
		if leg.Tab.Currency == "USD" && (len(leg.Entries) != 1 || leg.Tab.RecordedBalance["a"] != "-12.34") {
			t.Fatal(leg)
		}
	}
}

func TestDirectTallyPendingWithdrawalAndClosed(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	f.svc.SetCreditBalanceReader(syncapi.CreditBalance)
	a, _, e := changeParties(t, f, "review")
	out, err := f.svc.Correction(ctx, a, e.ID, directFor(e, "remove"))
	if err != nil || out.Tab.PendingBalance["a"] != "0" {
		t.Fatal(out, err)
	}
	a, _, e = changeParties(t, f, "notify")
	if _, err = f.svc.Close(ctx, a); err != nil {
		t.Fatal(err)
	}
	if _, err = f.svc.Correction(ctx, a, e.ID, directFor(e, "remove")); !errors.Is(err, ErrTabClosed) {
		t.Fatal(err)
	}
}

func TestOpeningChangesHTTPAndSettlement(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	a, _, opening := changeParties(t, f.tabFixture, "notify_one_way")
	edit := directFor(opening, "replace")
	post := func(account string, in CorrectionInput, code string) EntryResponse {
		t.Helper()
		path := "/v1/tabs/" + a.TabID + "/entries/" + opening.ID + "/correction"
		got := recordingHTTP(t, f, "POST", path, "Bearer "+f.jwtFor(t, account), in, true)
		var out EntryResponse
		if code != "" {
			if got.status < 400 || got.json(t)["error_code"] != code {
				t.Fatalf("expected %s, got %d %s", code, got.status, got.body)
			}
			return out
		}
		if got.status != 200 || json.Unmarshal(got.body, &out) != nil || len(out.Entries) < 3 {
			t.Fatalf("edit failed: %d %s", got.status, got.body)
		}
		return out
	}
	post(f.acctB, edit, "one_way_read_only")
	missing := edit
	missing.ExpectedRev = nil
	post(f.acctA, missing, "invalid_correction")
	out := post(f.acctA, edit, "")
	if !out.Tab.Access.Amend || !out.Tab.Access.Void || out.Tab.Balance["a"] != "-120.35" {
		t.Fatal(out)
	}
	next := out.Entries[2]
	rev := f.append(t, a, "a_to_b", "120.35", 1790000000000).Tab.Rev
	if _, err := f.svc.Settle(ctx, a, SettleInput{uuid.NewString(), rev}); err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{"remove", "replace"} {
		if _, err := f.svc.Correction(ctx, a, next.ID, directFor(next, action)); !errors.Is(err, ErrSettledRecord) {
			t.Fatal(action, err)
		}
	}
	if _, err := f.svc.Close(ctx, a); err != nil {
		t.Fatal(err)
	}
	if got := post(f.acctA, edit, ""); len(got.Entries) != 4 || got.Entry.ReplacedByEntryID == nil || *got.Entry.ReplacedByEntryID != next.ID {
		t.Fatal("lost acknowledgement replay after close", got)
	}
}

func TestOpeningChangesSettlementAndCloseRaces(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, race := range []string{"settle", "close", "retry", "void"} {
		a, b, e := changeParties(t, f, "notify")
		rev := f.append(t, a, "b_to_a", "100", 1790000000000).Tab.Rev
		edit := directFor(e, "replace")
		done := make(chan error, 1)
		go func() {
			var err error
			switch race {
			case "settle":
				_, err = f.svc.Settle(ctx, b, SettleInput{uuid.NewString(), rev})
			case "close":
				_, err = f.svc.Close(ctx, b)
			case "void":
				_, err = f.svc.Correction(ctx, b, e.ID, directFor(e, "remove"))
			case "retry":
				_, err = f.svc.Correction(ctx, a, e.ID, edit)
			}
			done <- err
		}()
		_, editErr := f.svc.Correction(ctx, a, e.ID, edit)
		otherErr := <-done
		got, err := f.svc.Get(ctx, a, 0)
		if err != nil {
			t.Fatal(err)
		}
		switch race {
		case "settle":
			if (editErr == nil) == (otherErr == nil) || (editErr != nil && !errors.Is(editErr, ErrSettledRecord)) ||
				(otherErr != nil && !errors.Is(otherErr, ErrStaleSettlement)) {
				t.Fatal(editErr, otherErr)
			}
		case "retry":
			if editErr != nil || otherErr != nil {
				t.Fatal(editErr, otherErr)
			}
		case "close":
			if otherErr != nil || got.Tab.ClosedAtMS == nil || (editErr != nil && !errors.Is(editErr, ErrTabClosed)) {
				t.Fatal(editErr, otherErr)
			}
		case "void":
			if (editErr == nil) == (otherErr == nil) {
				t.Fatal(editErr, otherErr)
			}
		}
		if editErr == nil && (got.Tab.Balance["a"] != "-220.35" || len(got.Entries) != 4) {
			t.Fatal(race, got)
		}
		if editErr != nil && race == "void" && (got.Tab.Balance["a"] != "-100" || len(got.Entries) != 3) {
			t.Fatal(got)
		}
		if editErr != nil && race != "void" && (got.Tab.Balance["a"] != "0" || len(got.Entries) != 2) {
			t.Fatal(race, got)
		}
	}
}

func TestPendingReplacementOneNoticeOrStale(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for _, kind := range []string{"entry", "opening"} {
		for _, answer := range []string{"accept", "dispute", "replace", "closed"} {
			a, b, e := changeParties(t, f, "review")
			if kind == "entry" {
				e = f.append(t, a, "a_to_b", "42", 1790000000010).Entry
			}
			in := directFor(e, "replace")
			var err error
			switch answer {
			case "accept":
				_, err = f.svc.Accept(ctx, b, e.ID)
			case "dispute":
				_, err = f.svc.Dispute(ctx, b, e.ID, "wrong amount")
			case "closed":
				_, err = f.svc.Close(ctx, b)
			}
			if err != nil {
				t.Fatal(err)
			}
			before, err := f.svc.Get(ctx, a, 0)
			if err != nil {
				t.Fatal(err)
			}
			for i := 0; i < 2; i++ {
				got, err := f.svc.Correction(ctx, a, e.ID, in)
				switch answer {
				case "replace":
					if err != nil || len(got.Entries) != 3 || got.Entries[2].Status != "pending" || got.Entries[2].Kind != kind {
						t.Fatal(got, err)
					}
				case "closed":
					if !errors.Is(err, ErrTabClosed) {
						t.Fatal(err)
					}
				default:
					if !errors.Is(err, ErrStaleReview) {
						t.Fatal(err)
					}
				}
			}
			after, err := f.svc.Get(ctx, a, 0)
			if err != nil || answer != "replace" && !reflect.DeepEqual(before, after) {
				t.Fatal("changed a reviewed row", answer, err)
			}
			var total, changed int
			err = f.pool.QueryRow(ctx, `SELECT COUNT(*),COUNT(*) FILTER (WHERE event_kind='entry_created' AND recipient_role='b')
			 FROM tab_notifications WHERE tab_id=$1 AND rev>$2`, a.TabID, before.Tab.Rev).Scan(&total, &changed)
			if err != nil || total != changed || (answer == "replace" && total != 1) || (answer != "replace" && total != 0) {
				t.Fatal(answer, total, changed, err)
			}
			if answer == "closed" {
				if _, err := f.svc.Correction(ctx, a, e.ID, directFor(e, "remove")); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}

func TestRecordedOpeningBothAuthors(t *testing.T) {
	f := newHTTPFixture(t)
	for _, author := range []string{"a", "b"} {
		a, b, e := changeParties(t, f.tabFixture, "notify")
		if author == "b" {
			// Model a historical replacement authored on the B side.
			mustRemovalSQL(t, f.tabFixture, "UPDATE tab_entries SET created_by='b' WHERE id=$1", e.ID)
			a, b = b, a
		}
		for _, action := range []string{"replace", "remove"} {
			path := "/v1/tabs/" + a.TabID + "/entries/" + e.ID + "/correction"
			got := recordingHTTP(t, f, "POST", path, "Bearer "+f.jwtFor(t, b.ActorAccountID), directFor(e, action))
			if got.status != 403 || got.json(t)["error_code"] != "written_by_other_side" {
				t.Fatal(author, action, got.status, got.body)
			}
		}
		if _, err := f.svc.Correction(t.Context(), a, e.ID, directFor(e, "remove")); err != nil {
			t.Fatal(err)
		}
	}
}
