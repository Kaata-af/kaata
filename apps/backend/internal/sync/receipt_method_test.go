package sync

import (
	"encoding/json"
	"testing"
)

func TestReceiptMethodConvergesAcrossCopiesAndSnapshots(t *testing.T) {
	create := moneyCreatedEvent("entry", "12.45", 1000)
	create.Payload = json.RawMessage(`{"entry_id":"entry","relationship_id":"person","type":"payment","amount_afn":12.45,"occurred_at_ms":100,"receipt_method":"cash"}`)
	change := currencyAmendment(`{"receipt_method":"bank"}`, HLC{PMS: 2000, DID: "till"})
	clear := currencyAmendment(`{"receipt_method":null}`, HLC{PMS: 3000, L: 1, DID: "till"})
	note := currencyAmendment(`{"note":"later"}`, HLC{PMS: 4000, DID: "legacy"})
	for _, edits := range [][]LedgerEvent{{note, change}, {change, note}, {change, clear, note}, {clear, note, change}} {
		p := NewProjection()
		if err := applyEntryCreated(&p, &create); err != nil {
			t.Fatal(err)
		}
		if method := p.Entries["entry"].ReceiptMethod; method == nil || *method != "cash" {
			t.Fatal("creation lost payment method")
		}
		for _, edit := range edits {
			if err := applyEntryAmended(&p, &edit); err != nil {
				t.Fatal(err)
			}
		}
		raw, err := ProjectionToJSON(p)
		if err != nil {
			t.Fatal(err)
		}
		var restored Projection
		if err := json.Unmarshal(raw, &restored); err != nil {
			t.Fatal(err)
		}
		row := projectEntries(restored.Entries)[0]
		if row.AmountAFN != "12.45" || row.Note == nil || *row.Note != "later" || row.UpdatedAt != 4000 || row.ReceiptMethodHLC == nil {
			t.Fatalf("receipt metadata changed independent fields: %+v", row)
		}
		if len(edits) == 2 {
			if row.ReceiptMethod == nil || *row.ReceiptMethod != "bank" || *row.ReceiptMethodHLC != change.HLC {
				t.Fatal("missing bank change")
			}
		} else if row.ReceiptMethod != nil || *row.ReceiptMethodHLC != clear.HLC {
			t.Fatal("cleared method was resurrected")
		}
	}
}

func TestReceiptMethodValidation(t *testing.T) {
	for _, c := range []struct {
		kind, payload string
		valid         bool
	}{
		{EventEntryCreated, `{"type":"payment"}`, true},
		{EventEntryCreated, `{"type":"payment","receipt_method":"cash"}`, true},
		{EventEntryCreated, `{"type":"payment","receipt_method":"other"}`, true},
		{EventEntryCreated, `{"type":"debt","receipt_method":"cash"}`, false},
		{EventEntryCreated, `{"type":"payment","receipt_method":"cash","transfer_id":"paired"}`, false},
		{EventEntryCreated, `{"type":"payment","receipt_method":"arbitrary"}`, false},
		{EventEntryAmended, `{"changes":{"receipt_method":"bank"}}`, true},
		{EventEntryAmended, `{"changes":{"receipt_method":null}}`, true},
		{EventEntryAmended, `{"changes":{"receipt_method":123}}`, false},
	} {
		if err := validateCurrencyPayload(PushEvent{EventType: c.kind, Payload: json.RawMessage(c.payload)}); (err == nil) != c.valid {
			t.Errorf("payload %s: %v", c.payload, err)
		}
	}
}
