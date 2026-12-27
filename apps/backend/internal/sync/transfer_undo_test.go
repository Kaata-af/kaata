package sync

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"
)

func TestTransferUndoChecksOriginalAndSettlement(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	original := transferInput(t, f)
	reverse := func(in PushInput) PushInput {
		var leg entryCreatedPayload
		if err := json.Unmarshal(in.Events[0].Payload, &leg); err != nil {
			t.Fatal(err)
		}
		undoID := uuid.NewSHA1(uuid.MustParse(leg.TransferID), []byte("kaata:transfer-undo"))
		undo := in
		undo.Events = transferEvents(t, f, f.ownerAcct, *in.Events[1].RelationshipID, *in.Events[0].RelationshipID)
		for i, side := range []string{"from", "to"} {
			id := uuid.NewSHA1(undoID, []byte("entry:"+side)).String()
			undo.Events[i].TargetID = &id
			changeTransfer(t, f, &undo.Events[i], map[string]any{
				"transfer_undo_of": leg.TransferID, "transfer_id": undoID.String(), "entry_id": id,
			})
		}
		return undo
	}
	undo := reverse(original)
	requirePairRejected(t, f, undo, rejectTransferOriginalPending, 2)
	out, err := f.svc.PushEvents(ctx, original)
	if err != nil {
		t.Fatal(err)
	}
	requireAccepted(t, out, 2)
	out, err = f.svc.PushEvents(ctx, undo)
	if err != nil {
		t.Fatal(err)
	}
	requireAccepted(t, out, 2)
	undoAfterSettlement := original
	undoAfterSettlement.Events = transferEvents(t, f, f.ownerAcct, *original.Events[0].RelationshipID, *original.Events[1].RelationshipID)
	out, err = f.svc.PushEvents(ctx, undoAfterSettlement)
	if err != nil {
		t.Fatal(err)
	}
	requireAccepted(t, out, 2)
	reversal := reverse(undoAfterSettlement)
	relationship := *original.Events[0].RelationshipID
	settled := f.membershipEvent(EventEntrySettled, f.anchorDeviceID, f.ownerAcct, relationship,
		map[string]any{"settled_at_ms": f.nextPMS(), "currency": "AFN"})
	settled.RelationshipID = &relationship
	f.signEvent(t, &settled, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, settled), 1)
	requirePairRejected(t, f, reversal, rejectTransferOriginalSettled, 9)
	out, err = f.svc.PushEvents(ctx, undo)
	if err != nil || len(out.Duplicates) != 2 {
		t.Fatalf("an admitted reversal still replays after settlement: %+v %v", out, err)
	}
}
