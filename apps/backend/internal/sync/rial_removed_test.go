package sync

import (
	"encoding/json"
	"testing"
	"time"
)

// Voids and tombstones stay in their signed unit. They cannot be edited to
// remove a fraction, and applying the conversion to them would lose history.
func TestRialRemovedRecords(t *testing.T) {
	f := newWebUsageFixture(t)
	ctx, v := t.Context(), f.vaultID
	exec := func(query string) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, v); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE vaults SET currency='IRR',default_entry_currency='IRR' WHERE vault_id=$1")
	rel := seedCreditContact(t, f.m1Fixture)
	removed := creditEntry(f.m1Fixture, rel, "debt", "1.23")
	removed.Payload = json.RawMessage(`{"currency":"IRR","entry_id":"` + *removed.TargetID + `","relationship_id":"` + rel + `","type":"debt","amount_afn":1.23,"occurred_at_ms":1000}`)
	requireAccepted(t, f.push(t, removed), 1)
	del := f.event(nil)
	del.EventType = EventEntryDeleted
	del.TargetID = removed.TargetID
	del.RelationshipID = &rel
	del.Payload = json.RawMessage(`{}`)
	requireAccepted(t, f.push(t, del), 1)
	exec(`INSERT INTO book_transactions(vault_id,revision,id,base_revision,mutation_id,kind,amount_minor,currency,occurred_on,category,note,payment_method,deleted)
  VALUES($1,2,gen_random_uuid(),1,gen_random_uuid(),'sale',123,'IRR','2026-11-01','','','cash',true)`)
	exec(`INSERT INTO cashbook_records(vault_id,revision,kind,id,base_revision,mutation_id,data) VALUES($1,2,'exchange',gen_random_uuid()::text,1,gen_random_uuid(),'{"from_currency":"IRR","from_minor":123,"to_currency":"IRT","to_minor":1,"voided":true}')`)
	for _, undo := range []bool{false, true} {
		review, err := f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, "IRR", undo, 270, nil)
		if err != nil {
			t.Fatal(err)
		}
		p := review.(*rialPreview)
		if p.Entries != 0 || p.Records != 0 || len(p.Blocks) != 0 {
			t.Fatal("removed records counted", p)
		}
		ev := f.event(nil)
		ev.HLC.PhysicalMS = time.Now().Add(time.Second).UnixMilli()
		ev.HLC.Logical = p.Version + 1
		ev.EventType = rialEvent
		ev.TargetID = &v
		ev.Payload, _ = json.Marshal(p.Change)
		ev = f.signed(t, ev, f.key)
		if _, err = f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, p.Change.From, undo, 270, &ev); err != nil {
			t.Fatal("switch", undo, err)
		}
		state, err := LoadVaultProjection(ctx, f.pool, v)
		if err != nil {
			t.Fatal(err)
		}
		x := state.Entries[*removed.TargetID]
		if x == nil || !x.IsDeleted || x.AmountAFN.String() != "1.23" || x.Currency != "IRR" {
			t.Fatal("removed tally changed", x)
		}
		var untouched bool
		if err := f.pool.QueryRow(ctx, `SELECT
      (SELECT deleted AND amount_minor=123 AND currency='IRR' AND revision=2 FROM book_transactions WHERE vault_id=$1)
      AND (SELECT revision=2 AND data='{"from_currency":"IRR","from_minor":123,"to_currency":"IRT","to_minor":1,"voided":true}'::jsonb FROM cashbook_records WHERE vault_id=$1)`, v).Scan(&untouched); err != nil || !untouched {
			t.Fatal("void changed", err)
		}
	}
}
