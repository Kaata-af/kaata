package sync

import (
	"testing"

	"github.com/google/uuid"
)

func newEntryMove(t *testing.T, f *m2Fixture) PushInput {
	t.Helper()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	from, to := *people[0].RelationshipID, *people[1].RelationshipID
	entryID, replacementID, when := uuid.NewString(), uuid.NewString(), f.nextPMS()
	before := map[string]any{"type": "debt", "currency": "AFN", "amount_afn": 12.34,
		"note": "before", "occurred_at_ms": when - 1000, "recorded_at_ms": when}
	entry := f.membershipEvent(EventEntryCreated, f.anchorDeviceID, f.ownerAcct, entryID, before)
	entry.RelationshipID = &from
	changeTransfer(t, f, &entry, map[string]any{"entry_id": entryID, "relationship_id": from})
	requireAccepted(t, f.pushAs(t, f.ownerAcct, entry), 1)
	remove := f.membershipEvent(EventEntryDeleted, f.anchorDeviceID, f.ownerAcct, entryID, map[string]any{"move_before": before})
	remove.RelationshipID = &from
	changeTransfer(t, f, &remove, map[string]any{"entry_move_id": remove.EventID})
	replacement := f.membershipEvent(EventEntryCreated, f.anchorDeviceID, f.ownerAcct, replacementID, map[string]any{
		"type": "payment", "currency": "USD", "amount_afn": 2.35, "note": "corrected", "receipt_method": "bank",
		"occurred_at_ms": when - 2000, "recorded_at_ms": when + 1,
		"entry_id": replacementID, "relationship_id": to, "entry_move_id": remove.EventID,
	})
	replacement.RelationshipID = &to
	f.signEvent(t, &replacement, f.anchorPriv)
	return PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, DeviceID: f.anchorDeviceID, Move: true, Events: []PushEvent{remove, replacement}}
}

func checkEntryMoveBalances(t *testing.T, f *m2Fixture, in PushInput, wantFrom, wantTo int64) {
	t.Helper()
	tx, err := f.pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	from, err := CreditBalance(t.Context(), tx, in.VaultID, *in.Events[0].RelationshipID, "AFN")
	if err != nil || from != wantFrom {
		t.Fatalf("source balance %d, want %d, err %v", from, wantFrom, err)
	}
	to, err := CreditBalance(t.Context(), tx, in.VaultID, *in.Events[1].RelationshipID, "USD")
	if err != nil || to != wantTo {
		t.Fatalf("destination balance %d, want %d, err %v", to, wantTo, err)
	}
}

func TestEntryMoveAtomicRoute(t *testing.T) {
	f := newM2Fixture(t)
	in := newEntryMove(t, f)
	checkEntryMoveBalances(t, f, in, 1234, 0)
	in.Move = false
	requirePairRejected(t, f, in, "entry_move_required", 3)
	in.Move = true
	response, err := f.svc.PushEvents(t.Context(), in)
	if err != nil || len(response.Accepted) != 2 || response.Accepted[1].ServerSeq != response.Accepted[0].ServerSeq+1 {
		t.Fatalf("atomic move: %+v %v", response, err)
	}
	checkEntryMoveBalances(t, f, in, 0, -235)
	response, err = f.svc.PushEvents(t.Context(), in)
	if err != nil || len(response.Duplicates) != 2 || len(response.Accepted) != 0 {
		t.Fatalf("retry: %+v %v", response, err)
	}
	checkEntryMoveBalances(t, f, in, 0, -235)
	page, err := f.svc.PullEvents(t.Context(), PullInput{VaultID: f.vaultID, AccountID: f.ownerAcct, AfterServerSeq: 3, Limit: 1})
	if err != nil || len(page.Events) != 2 || page.Events[0].EventID != in.Events[0].EventID || page.Events[1].EventID != in.Events[1].EventID {
		t.Fatalf("move split across pages: %+v %v", page, err)
	}
}

func TestEntryMoveRefusesBothLegs(t *testing.T) {
	f := newM2Fixture(t)
	in := newEntryMove(t, f)
	if _, err := f.pool.Exec(t.Context(), `UPDATE vault_members SET role='clerk' WHERE vault_id=$1`, in.VaultID); err != nil {
		t.Fatal(err)
	}
	requirePairRejected(t, f, in, "insufficient_role", 3)
	checkEntryMoveBalances(t, f, in, 1234, 0)
	if _, err := f.pool.Exec(t.Context(), `UPDATE vault_members SET role='editor' WHERE vault_id=$1`, in.VaultID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO customer_credit_limits(vault_id,relationship_id,currency,max_pay_minor,mode,updated_at_ms,restrict_editors)
		VALUES ($1,$2,'USD',0,'clerk_block',1,true)`, in.VaultID, *in.Events[1].RelationshipID); err != nil {
		t.Fatal(err)
	}
	requirePairRejected(t, f, in, "credit_limit_exceeded", 3)
	checkEntryMoveBalances(t, f, in, 1234, 0)
}
