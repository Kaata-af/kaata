package tabs

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"github.com/google/uuid"
	syncapi "github.com/matee/kaata-backend/internal/sync"
)

func TestCancelInvitationPreservesPrivateBookAndOrdinaryProposals(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	relationship, boundary := uuid.NewString(), int64(200)
	pushPrivateCreditEntry(t, f.tabFixture, relationship, "debt", "125", 100)
	created, err := f.svc.Create(ctx, CreateInput{Currency: "AFN", Label: "A", AccountID: &f.acctA,
		VaultID: &f.vaultA, RelationshipID: &relationship, LinkedAtMS: &boundary,
		Opening: &OpeningInput{Direction: "a_to_b", Amount: "125", OccurredAtMS: 100}})
	if err != nil {
		t.Fatal(err)
	}
	a := f.party(t, created.MyToken, created.Tab.ID)
	ordinary := f.append(t, a, "a_to_b", "10", 250).Entry
	url := "/v1/tabs/" + created.Tab.ID + "/cancel-invitation"
	jwt := "Bearer " + f.jwtFor(t, f.acctA)
	clerk := seedAccount(t, f.pool, "clerk@example.com", "Clerk")
	seedMember(t, f.pool, f.vaultA, clerk, "clerk")
	if got := f.do(t, "POST", url, "Bearer "+f.jwtFor(t, clerk), nil); got.status != 403 {
		t.Fatalf("clerk cancellation returned %d", got.status)
	}
	got := f.do(t, "POST", url, jwt, map[string]bool{"withdraw_unjoined_opening": false})
	var result TabResponse
	if got.status != 200 || json.Unmarshal(got.body, &result) != nil || result.Tab.ClosedAtMS == nil ||
		!result.Tab.UnjoinedInvitation || len(result.Entries) != 3 {
		t.Fatalf("unexpected cleanup: %d %s", got.status, got.body)
	}
	entries := map[string]Entry{}
	for _, entry := range result.Entries {
		entries[entry.ID] = entry
	}
	if entries[created.Entries[0].ID].VoidedByEntryID == nil || entries[ordinary.ID].Status != "pending" || entries[ordinary.ID].VoidedByEntryID != nil {
		t.Fatal("cancellation must withdraw just the opening copy")
	}
	if balance := readPrivateCreditBalance(t, f.tabFixture, relationship); balance != 13500 {
		t.Fatalf("private 125 plus genuine 10 became %d", balance)
	}
	if again := f.do(t, "POST", url, jwt, nil); again.status != 200 || !reflect.DeepEqual(got.json(t), again.json(t)) {
		t.Fatalf("retry changed result: %s", again.body)
	}
	b := f.party(t, created.InviteToken, created.Tab.ID)
	if _, err = f.svc.Join(ctx, b, JoinInput{Label: "B", AccountID: &f.acctB}); !errors.Is(err, ErrTabClosed) {
		t.Fatalf("cancelled invite remained usable: %v", err)
	}
}

func TestCancelInvitationRejectsJoinedAndRecipient(t *testing.T) {
	f := newHTTPFixture(t)
	jwtA, jwtB := "Bearer "+f.jwtFor(t, f.acctA), "Bearer "+f.jwtFor(t, f.acctB)
	created := f.createOverHTTP(t, jwtA)
	base := "/v1/tabs/" + created.Tab.ID
	if got := f.do(t, "POST", base+"/join", jwtB, map[string]string{"token": created.InviteToken, "label": "B"}); got.status != 200 {
		t.Fatalf("join: %d %s", got.status, got.body)
	}
	before := f.do(t, "GET", base, jwtA, nil)
	if got := f.do(t, "POST", base+"/cancel-invitation", jwtA, nil); got.status != 409 || got.json(t)["error_code"] != "invitation_already_joined" {
		t.Fatalf("stale sender: %d %s", got.status, got.body)
	}
	if got := f.do(t, "POST", base+"/cancel-invitation", jwtB, nil); got.status != 403 || got.json(t)["error_code"] != "not_party_a" {
		t.Fatalf("recipient: %d %s", got.status, got.body)
	}
	after := f.do(t, "GET", base, jwtA, nil)
	if before.status != 200 || after.status != 200 || !reflect.DeepEqual(before.json(t), after.json(t)) {
		t.Fatal("cancellation of a stale invitation changed a joined tab")
	}
}

func TestCancelInvitationRacesFirstJoin(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	for range 8 {
		created := f.create(t, "A", "a_to_b", "125")
		a, b := f.party(t, created.MyToken, created.Tab.ID), f.party(t, created.InviteToken, created.Tab.ID)
		start := make(chan struct{})
		cancel, join := make(chan error, 1), make(chan error, 1)
		go func() {
			<-start
			_, err := f.svc.CancelInvitation(ctx, a)
			cancel <- err
		}()
		go func() {
			<-start
			_, err := f.svc.Join(ctx, b, JoinInput{Label: "B", AccountID: &f.acctB})
			join <- err
		}()
		close(start)
		cancelErr, joinErr := <-cancel, <-join
		joined := joinErr == nil
		if !(joined && errors.Is(cancelErr, ErrInvitationAlreadyJoined) || cancelErr == nil && errors.Is(joinErr, ErrTabClosed)) {
			t.Fatalf("cancel=%v join=%v", cancelErr, joinErr)
		}
		got, err := f.svc.Get(ctx, a, 0)
		if err != nil || (got.Tab.ClosedAtMS == nil) != joined || (got.Entries[0].VoidedByEntryID == nil) != joined {
			t.Fatalf("race left inconsistent invitation: %+v %v", got, err)
		}
	}
}

func TestCancelGroupInvitationBeforeFirstTally(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	f.svc.SetCreditBalanceReader(syncapi.CreditBalance)
	f.svc.SetGroupCurrencyHistoryReader(syncapi.HasCurrencyHistory)
	f.svc.SetGroupSourceLatestRecordedAtReader(syncapi.GroupSourceLatestRecordedAt)
	f.svc.SetGroupSourceCurrenciesReader(syncapi.GroupSourceCurrencies)
	token, err := newPartyToken()
	if err != nil {
		t.Fatal(err)
	}
	relationship := uuid.NewString()
	group, err := f.svc.CreateGroup(ctx, GroupCreateInput{RequestID: uuid.NewString(), InviteToken: token, RecordingMode: "notify",
		Label: "A", VaultID: f.vaultA, RelationshipID: relationship, AccountID: f.acctA, Currencies: []GroupCurrencyInput{{Currency: "AFN"}}})
	if err != nil {
		t.Fatal(err)
	}
	closed, err := f.svc.CancelGroupInvitation(ctx, group.Group.ID, f.acctA, "a")
	if err != nil || closed.Group.ClosedAtMS == nil || len(closed.Tabs) != 1 || len(closed.Tabs[0].Entries) != 0 {
		t.Fatalf("empty invitation cancellation: %+v %v", closed, err)
	}
	pushPrivateCreditEntry(t, f, relationship, "debt", "50", 100)
	if balance := readPrivateCreditBalance(t, f, relationship); balance != 5000 {
		t.Fatalf("private tally on the original relationship became %d", balance)
	}
}

func TestAbandonGroupCreationPreventsLateCreate(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	in := groupInput(t, f.tabFixture, "notify")
	before := readPrivateCreditBalance(t, f.tabFixture, in.RelationshipID)
	path := "/v1/tab-groups/" + in.RequestID + "/abandon-creation"
	body := map[string]string{"vault_id": in.VaultID, "relationship_id": in.RelationshipID}
	if unauthorised := groupHTTP(t, f, "POST", path, f.acctB, body, true); unauthorised.status != 403 {
		t.Fatalf("another account could abandon request: %d %s", unauthorised.status, unauthorised.body)
	}
	for range 2 {
		if got := groupHTTP(t, f, "POST", path, f.acctA, body, true); got.status != 200 || got.json(t)["abandoned"] != true {
			t.Fatalf("abandon creation: %d %s", got.status, got.body)
		}
	}
	if _, err := f.svc.CreateGroup(ctx, in); !errors.Is(err, ErrTabClosed) {
		t.Fatalf("a delayed creation was not rejected: %v", err)
	}
	// A backend instance from before this change still takes the contact lock
	// and uses the same insert. The migration must protect that writer too.
	if _, err := f.pool.Exec(ctx, `INSERT INTO tab_groups
	 (id,recording_mode,invite_token_hash,request_hash,a_account_id,a_vault_id,a_relationship_id)
	 VALUES($1::uuid,'notify',$2,$3,$4::uuid,$5::uuid,$6::uuid)`,
		in.RequestID, hashPartyToken(in.InviteToken), groupReceiptCreate(in), in.AccountID, in.VaultID, in.RelationshipID); err == nil {
		t.Fatal("a legacy writer bypassed the durable cancellation")
	}
	if balance := readPrivateCreditBalance(t, f.tabFixture, in.RelationshipID); balance != before {
		t.Fatalf("abandoning an uncommitted invitation changed the private balance: %d", balance)
	}
}

func TestAbandonGroupCreationRacesCreate(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	f.svc.SetCreditBalanceReader(syncapi.CreditBalance)
	f.svc.SetGroupSourceCurrenciesReader(syncapi.GroupSourceCurrencies)
	f.svc.SetGroupSourceLatestRecordedAtReader(syncapi.GroupSourceLatestRecordedAt)
	for range 5 {
		token, err := newPartyToken()
		if err != nil {
			t.Fatal(err)
		}
		in := GroupCreateInput{RequestID: uuid.NewString(), InviteToken: token, RecordingMode: "notify",
			Label: "A", VaultID: f.vaultA, RelationshipID: uuid.NewString(), AccountID: f.acctA,
			Currencies: []GroupCurrencyInput{{Currency: "AFN"}}}
		start := make(chan struct{})
		created := make(chan error, 1)
		type abandonment struct {
			abandoned bool
			err       error
		}
		cancelled := make(chan abandonment, 1)
		go func() {
			<-start
			_, err := f.svc.CreateGroup(ctx, in)
			created <- err
		}()
		go func() {
			<-start
			ok, err := f.svc.AbandonGroupCreation(ctx, in.RequestID, in.AccountID, in.VaultID, in.RelationshipID)
			cancelled <- abandonment{ok, err}
		}()
		close(start)
		createErr, result := <-created, <-cancelled
		if result.err != nil || (result.abandoned && !errors.Is(createErr, ErrTabClosed)) || (!result.abandoned && createErr != nil) {
			t.Fatalf("inconsistent race: create %v, abandon %+v", createErr, result)
		}
		if !result.abandoned {
			path := "/v1/tab-groups/" + in.RequestID + "/abandon-creation"
			body := map[string]string{"vault_id": in.VaultID, "relationship_id": in.RelationshipID}
			if again := groupHTTP(t, f, "POST", path, f.acctA, body, true); again.status != 200 || again.json(t)["abandoned"] != false {
				t.Fatalf("committed group was mistaken for an unstarted request: %d %s", again.status, again.body)
			}
			if _, err := f.svc.CancelGroupInvitation(ctx, in.RequestID, in.AccountID, "a"); err != nil {
				t.Fatalf("cancel the exact committed invitation: %v", err)
			}
		}
	}
}

func TestCancelGroupInvitationReleasesAllPrivateCurrencies(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	input := groupInput(t, f.tabFixture, "notify")
	group, err := f.svc.CreateGroup(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	publishRequestRecipient(t, f.tabFixture)
	request, err := f.svc.SendPeopleRequest(ctx, f.acctA, group.Group.ID, f.acctB)
	if err != nil {
		t.Fatal(err)
	}
	user, device := uuid.NewString(), uuid.NewString()
	payload, _ := json.Marshal(map[string]string{"user_id": user, "name": "Customer"})
	if _, err := f.pool.Exec(ctx, `INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,target_id,relationship_id,event_type,payload,server_seq)
		VALUES($1::uuid,$2::uuid,200,0,$3::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'person_added',$7::jsonb,3)`,
		uuid.NewString(), f.vaultA, device, f.acctA, user, input.RelationshipID, payload); err != nil {
		t.Fatal(err)
	}
	ledger := syncapi.NewService(f.pool)
	before, err := ledger.WebLedger(ctx, f.acctA, device, f.vaultA)
	if err != nil || len(before.People) != 1 || before.People[0].Shared == nil || before.People[0].Shared.UnusedInvitationsOnly {
		t.Fatalf("open invitation marked private: %+v %v", before, err)
	}
	leg := "/v1/tabs/" + group.Tabs[0].Tab.ID + "/cancel-invitation"
	if got := groupHTTP(t, f, "POST", leg, f.acctA, nil, true); got.status != 409 || got.json(t)["error_code"] != "shared_account_operation_required" {
		t.Fatalf("individual leg: %d %s", got.status, got.body)
	}
	path := "/v1/tab-groups/" + group.Group.ID + "/cancel-invitation"
	got := groupHTTP(t, f, "POST", path, f.acctA, struct{}{}, true)
	var result GroupResponse
	if got.status != 200 || json.Unmarshal(got.body, &result) != nil || result.Group.ClosedAtMS == nil || len(result.Tabs) != 2 {
		t.Fatalf("group cancellation: %d %s", got.status, got.body)
	}
	for _, item := range result.Tabs {
		if item.Tab.ClosedAtMS == nil || !item.Tab.UnjoinedInvitation || len(item.Entries) != 2 || item.Entries[0].VoidedByEntryID == nil {
			t.Fatalf("incomplete cancellation: %+v", item)
		}
	}
	if again := groupHTTP(t, f, "POST", path, f.acctA, nil, true); again.status != 200 || !reflect.DeepEqual(got.json(t), again.json(t)) {
		t.Fatalf("group retry changed result: %d %s", again.status, again.body)
	}
	var notices int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM account_connection_notifications WHERE event_kind='shared_invite_cancelled' AND source_id=$1::uuid`, request.ID).Scan(&notices); err != nil || notices != 1 {
		t.Fatalf("expected one cancellation notice, got %d, %v", notices, err)
	}
	after, err := ledger.WebLedger(ctx, f.acctA, device, f.vaultA)
	if err != nil || len(after.People) != 1 || after.People[0].Shared == nil || !after.People[0].Shared.UnusedInvitationsOnly ||
		!after.People[0].Shared.PrivateWritable || !reflect.DeepEqual(before.People[0].Shared.Balances, after.People[0].Shared.Balances) ||
		len(after.SharedPrivateEntries) != 2 || after.SharedPrivateEntries[0].ReadOnly || after.SharedPrivateEntries[1].ReadOnly {
		t.Fatalf("private balances or editing changed: %+v %v", after, err)
	}
}

func TestCancelGroupInvitationRejectsParticipationAtomically(t *testing.T) {
	for _, joined := range []bool{true, false} {
		t.Run(map[bool]string{true: "joined", false: "legacy currency binding"}[joined], func(t *testing.T) {
			f := newHTTPFixture(t)
			ctx := t.Context()
			input := groupInput(t, f.tabFixture, "notify")
			created, err := f.svc.CreateGroup(ctx, input)
			if err != nil {
				t.Fatal(err)
			}
			id := created.Group.ID
			path := "/v1/tab-groups/" + id + "/cancel-invitation"
			if joined {
				if _, err = f.svc.JoinGroup(ctx, id, joinGroupInput(f.tabFixture, input)); err != nil {
					t.Fatal(err)
				}
				if got := groupHTTP(t, f, "POST", path, f.acctB, nil, true); got.status != 403 || got.json(t)["error_code"] != "not_party_a" {
					t.Fatalf("recipient: %d %s", got.status, got.body)
				}
			} else {
				// Simulate evidence only in the last currency. The preceding
				// opening withdrawal must roll back with the entire group.
				if _, err = f.pool.Exec(ctx, `UPDATE tab_parties SET account_bound_once=TRUE WHERE tab_id=$1::uuid AND role='b'`, created.Tabs[1].Tab.ID); err != nil {
					t.Fatal(err)
				}
			}
			before, err := f.svc.GetGroup(ctx, id, f.acctA, "a")
			if err != nil {
				t.Fatal(err)
			}
			if got := groupHTTP(t, f, "POST", path, f.acctA, nil, true); got.status != 409 || got.json(t)["error_code"] != "invitation_already_joined" {
				t.Fatalf("stale group: %d %s", got.status, got.body)
			}
			after, err := f.svc.GetGroup(ctx, id, f.acctA, "a")
			if err != nil || !reflect.DeepEqual(before, after) {
				t.Fatalf("failed cancellation changed shared history: %+v %v", after, err)
			}
		})
	}
}

func TestCancelGroupInvitationAfterDeclineOrExpiry(t *testing.T) {
	for _, state := range []string{"declined", "expired"} {
		t.Run(state, func(t *testing.T) {
			f := newTabFixture(t)
			ctx := t.Context()
			in := groupInput(t, f, "notify")
			group, err := f.svc.CreateGroup(ctx, in)
			if err != nil {
				t.Fatal(err)
			}
			publishRequestRecipient(t, f)
			request, err := f.svc.SendPeopleRequest(ctx, f.acctA, group.Group.ID, f.acctB)
			if err != nil {
				t.Fatal(err)
			}
			if state == "declined" {
				err = f.svc.DeclinePeopleRequest(ctx, f.acctB, request.ID)
			} else {
				_, err = f.pool.Exec(ctx, `UPDATE people_requests SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1::uuid`, request.ID)
			}
			if err != nil {
				t.Fatal(err)
			}
			before := readPrivateCreditBalance(t, f, in.RelationshipID)
			closed, err := f.svc.CancelGroupInvitation(ctx, group.Group.ID, f.acctA, "a")
			if err != nil || closed.Group.ClosedAtMS == nil {
				t.Fatalf("could not return to private after %s: %+v %v", state, closed, err)
			}
			if after := readPrivateCreditBalance(t, f, in.RelationshipID); after != before {
				t.Fatalf("original private balance changed from %d to %d", before, after)
			}
			if _, err = f.svc.JoinGroup(ctx, group.Group.ID, joinGroupInput(f, in)); !errors.Is(err, ErrNotFound) && !errors.Is(err, ErrTabClosed) {
				t.Fatalf("original link was not blocked: %v", err)
			}
		})
	}
}
