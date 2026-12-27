package sync

import (
	"encoding/json"
	"testing"
)

func TestDeletedTallyWebHistoryUsesClockOrder(t *testing.T) {
	editor, deleter := "editor", "deleter"
	create := LedgerEvent{EventType: EventEntryCreated, EventID: "create", VaultID: "vault",
		TargetID: "tally", HLC: HLC{PMS: 100}, Payload: json.RawMessage(`{"entry_id":"tally","relationship_id":"rel","type":"debt","currency":"AFN","amount_afn":10,"occurred_at_ms":100}`)}
	edit := LedgerEvent{EventType: EventEntryAmended, EventID: "edit", VaultID: "vault",
		TargetID: "tally", HLC: HLC{PMS: 200}, ActorAccountID: &editor, Payload: json.RawMessage(`{"changes":{"amount_afn":100.01}}`)}
	remove := LedgerEvent{EventType: EventEntryDeleted, EventID: "delete", VaultID: "vault",
		TargetID: "tally", HLC: HLC{PMS: 300}, ActorAccountID: &deleter, Payload: json.RawMessage(`{}`)}
	late := edit
	late.EventID, late.HLC.PMS = "later edit", 400
	late.Payload = json.RawMessage(`{"changes":{"amount_afn":999}}`)
	for _, input := range [][]LedgerEvent{{create, edit, remove, late}, {create, remove, edit, late}} {
		p, err := ApplyEvents(input)
		if err != nil {
			t.Fatal(err)
		}
		p.Users["person"] = &UserProjection{ID: "person", DisplayName: "Customer"}
		p.Relationships["rel"] = &RelationshipProjection{ID: "rel", VaultID: "vault", UserBID: "person"}
		view := WebLedger{VaultID: "vault", LegacyCurrency: "AFN", DefaultEntryCurrency: "AFN"}
		if err := populateWebLedger(&view, &p, input, nil); err != nil {
			t.Fatal(err)
		}
		if len(view.Entries) != 1 || !view.Entries[0].IsDeleted || view.Entries[0].AmountAFN != "100.01" {
			t.Fatalf("wrong tombstone: %+v", view.Entries)
		}
		history := view.Entries[0].DeletionHistory
		if history == nil || derefStr(history.EditedByAccountID) != editor || derefStr(history.DeletedByAccountID) != deleter ||
			history.EditedAtMS == nil || *history.EditedAtMS != 200 || history.DeletedAtMS != 300 {
			t.Fatalf("wrong deletion evidence: %+v", history)
		}
		shared := WebLedger{VaultID: "vault", LegacyCurrency: "AFN", DefaultEntryCurrency: "AFN"}
		if err := populateWebLedger(&shared, &p, input, map[string]bool{"rel": true}); err != nil {
			t.Fatal(err)
		}
		if len(shared.SharedPrivateEntries) != 1 || shared.SharedPrivateEntries[0].DeletionHistory != nil {
			t.Fatal("shared history exposed the private actor evidence")
		}
	}
}
