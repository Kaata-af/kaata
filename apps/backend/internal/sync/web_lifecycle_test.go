package sync

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestObservedPrivateSettlementRejectsConcurrentTallyAndKeepsBackdatedNewChapter(t *testing.T) {
	testPrivateSettlement(t, false)
}

func TestObservedPrivateSettlementAfterCancelledInvitations(t *testing.T) {
	testPrivateSettlement(t, true)
}

func seedSettlementInvitation(t *testing.T, f *m1Fixture, relationship, currency string) string {
	t.Helper()
	id := uuid.NewString()
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO tabs(id,currency,closed_at,closed_by) VALUES ($1,$2,NOW(),'a')`, id, currency); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
		VALUES ($1,'a',$2,$3,$4,$5,NOW(),0,nextval('tab_party_history_order_seq')),($1,'b',$6,NULL,NULL,NULL,NULL,NULL,NULL)`,
		id, uuid.NewString(), f.accountID, f.vaultID, relationship, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	return id
}

func testPrivateSettlement(t *testing.T, cancelled bool) {
	f := newM1Fixture(t)
	relationship := seedCreditContact(t, f)
	base := time.Now().Add(-time.Minute).UnixMilli()
	entry := func(kind string, recorded, business int64) PushEvent {
		t.Helper()
		ev := creditEntry(f, relationship, kind, "12.34")
		var payload map[string]any
		if err := json.Unmarshal(ev.Payload, &payload); err != nil {
			t.Fatal(err)
		}
		payload["recorded_at_ms"], payload["occurred_at_ms"] = recorded, business
		ev.Payload, _ = json.Marshal(payload)
		return ev
	}
	read := func() *WebLedger {
		t.Helper()
		ledger, err := f.svc.WebLedger(t.Context(), f.accountID, f.deviceID, f.vaultID)
		if err != nil {
			t.Fatal(err)
		}
		return ledger
	}
	settle := func(expected, boundary int64) PushEvent {
		ev := f.event(nil)
		ev.EventType, ev.RelationshipID, ev.TargetID = EventEntrySettled, &relationship, &relationship
		ev.Payload, _ = json.Marshal(map[string]any{"expected_server_seq": expected, "settled_at_ms": boundary, "currency": "AFN"})
		return ev
	}
	assertRejected := func(result *PushResponse, reason string) {
		t.Helper()
		if len(result.Rejected) != 1 || result.Rejected[0].Reason != reason {
			t.Fatalf("wanted %s, got %+v", reason, result)
		}
	}
	f.push(t, entry("debt", base+1, base-10), entry("payment", base+2, base-20))
	if cancelled {
		tab := seedSettlementInvitation(t, f, relationship, "AFN")
		// The empty currency must not keep a fully settled private book open.
		seedSettlementInvitation(t, f, relationship, "USD")
		opening, withdrawal := uuid.NewString(), uuid.NewString()
		if _, err := f.pool.Exec(t.Context(), `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,kind,voids_entry_id)
			VALUES ($1,$2,1,1,'a','a_to_b',1234,$3,'pending','opening',NULL),
			       ($4,$2,2,2,'a','b_to_a',1234,$3,'accepted','void',$1)`, opening, tab, base, withdrawal); err != nil {
			t.Fatal(err)
		}
		if _, err := f.pool.Exec(t.Context(), `UPDATE tab_entries SET voided_by_entry_id=$2 WHERE id=$1`, opening, withdrawal); err != nil {
			t.Fatal(err)
		}
	}
	observed := read()
	stale := settle(observed.ServerSeq, base+2)
	concurrent := entry("debt", base+3, base-30)
	stale.HLC = concurrent.HLC
	stale.HLC.Logical++ // Push applies each batch in signed HLC order.
	assertRejected(f.push(t, concurrent, stale), rejectSettlementChanged)
	assertRejected(f.push(t, settle(read().ServerSeq, base+3)), rejectSettlementNotZero)
	f.push(t, entry("payment", base+4, base-40))
	assertRejected(f.push(t, settle(read().ServerSeq, base+5)), rejectSettlementChanged)
	valid := settle(read().ServerSeq, base+4)
	if got := f.push(t, valid); len(got.Accepted) != 1 || len(got.Rejected) != 0 {
		t.Fatalf("settlement refused: %+v", got)
	}
	person := read().People[0]
	if person.IsSettled == nil || !*person.IsSettled || person.LastEntryAt == nil || *person.LastEntryAt != base-10 {
		t.Fatalf("private settlement or business date missing: %+v", person)
	}
	assertRejected(f.push(t, settle(read().ServerSeq, base+4)), rejectSettlementEmpty)
	newEntry := entry("debt", base+5, base-50)
	f.push(t, newEntry)
	if got := f.push(t, valid); len(got.Duplicates) != 1 || len(got.Rejected) != 0 {
		t.Fatalf("lost-response retry changed: %+v", got)
	}
	ledger := read()
	if len(ledger.People) != 1 || ledger.People[0].SettledThrough["AFN"] != base+4 {
		t.Fatalf("lost settlement chapter: %+v", ledger.People)
	}
	entries := ledger.Entries
	if cancelled {
		if len(entries) != 0 || ledger.People[0].Shared == nil || !ledger.People[0].Shared.UnusedInvitationsOnly {
			t.Fatal("cancelled invitation was lost or duplicated")
		}
		entries = ledger.SharedPrivateEntries
	}
	if len(entries) != 5 || ledger.People[0].IsSettled == nil || *ledger.People[0].IsSettled {
		t.Fatal("new private chapter missing")
	}
	for _, row := range entries {
		if row.ID == *newEntry.TargetID {
			if row.ReadOnly || row.SettledAt != nil {
				t.Fatalf("backdated new entry became settled: %+v", row)
			}
		} else if !row.ReadOnly || row.SettledAt == nil {
			t.Fatalf("settled row mutable: %+v", row)
		}
	}
}

func TestObservedSettlementRejectsAnyRealSharedHistory(t *testing.T) {
	f := newM1Fixture(t)
	for _, evidence := range []string{"active", "joined", "ordinary", "pending opening", "settlement"} {
		t.Run(evidence, func(t *testing.T) {
			rel := seedCreditContact(t, f)
			f.push(t, creditEntry(f, rel, "debt", "10"), creditEntry(f, rel, "payment", "10"))
			view, err := f.svc.WebLedger(t.Context(), f.accountID, f.deviceID, f.vaultID)
			if err != nil {
				t.Fatal(err)
			}
			seedSettlementInvitation(t, f, rel, "AFN")
			// A real shared period in a different currency still blocks a
			// private-only statement for this customer.
			tab := seedSettlementInvitation(t, f, rel, "USD")
			switch evidence {
			case "active":
				_, err = f.pool.Exec(t.Context(), `UPDATE tabs SET closed_at=NULL,closed_by=NULL WHERE id=$1`, tab)
			case "joined":
				_, err = f.pool.Exec(t.Context(), `UPDATE tab_parties SET joined_at=NOW() WHERE tab_id=$1 AND role='b'`, tab)
			case "ordinary", "pending opening":
				kind := map[string]string{"ordinary": "entry", "pending opening": "opening"}[evidence]
				_, err = f.pool.Exec(t.Context(), `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,kind)
					VALUES($1,$2,1,1,'a','a_to_b',100,100,'pending',$3)`, uuid.NewString(), tab, kind)
			case "settlement":
				_, err = f.pool.Exec(t.Context(), `INSERT INTO tab_settlements(id,tab_id,rev,through_seq,settled_at_ms,created_by,actor_account_id,actor_member_role,semantics_version)
					VALUES($1,$2,1,1,100,'a',$3,'account','1')`, uuid.NewString(), tab, f.accountID)
			}
			if err != nil {
				t.Fatal(err)
			}
			var latest int64
			for _, row := range view.Entries {
				if row.RelationshipID == rel {
					latest = max(latest, row.RecordedAtMS)
				}
			}
			ev := f.event(nil)
			ev.EventType, ev.RelationshipID, ev.TargetID = EventEntrySettled, &rel, &rel
			ev.Payload, _ = json.Marshal(map[string]any{"expected_server_seq": view.ServerSeq, "settled_at_ms": latest, "currency": "AFN"})
			if got := f.push(t, ev); len(got.Rejected) != 1 || got.Rejected[0].Reason != RejectReasonSharedTallyRequired {
				t.Fatalf("real history bypassed settlement gate: %+v", got)
			}
		})
	}
}

func TestObservedPersonArchiveAndRestoreKeepsEntries(t *testing.T) {
	f := newM1Fixture(t)
	relationship := seedCreditContact(t, f)
	f.push(t, creditEntry(f, relationship, "debt", "35.50"))
	read := func() *WebLedger {
		t.Helper()
		ledger, err := f.svc.WebLedger(t.Context(), f.accountID, f.deviceID, f.vaultID)
		if err != nil {
			t.Fatal(err)
		}
		return ledger
	}
	lifecycle := func(kind string) PushEvent {
		ledger := read()
		ev := f.event(nil)
		ev.EventType, ev.RelationshipID, ev.TargetID = kind, &relationship, &ledger.People[0].UserID
		ev.Payload, _ = json.Marshal(map[string]any{"expected_server_seq": ledger.ServerSeq})
		return ev
	}
	archived := lifecycle(EventPersonArchived)
	group := seedSyncGroup(t, f, relationship, "a")
	if got := f.push(t, archived); len(got.Rejected) != 1 || got.Rejected[0].Reason != rejectPersonShared {
		t.Fatalf("a concurrently linked person was hidden: %+v", got)
	}
	if _, err := f.pool.Exec(t.Context(), `UPDATE tab_groups SET closed_at=NOW(),closed_by='a' WHERE id=$1::uuid`, group); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1::uuid`, f.vaultID); err != nil {
		t.Fatal(err)
	}
	if got := f.push(t, archived); len(got.Rejected) != 1 || got.Rejected[0].Reason != rejectPersonChanged {
		t.Fatalf("a closed book was writable: %+v", got)
	}
	if _, err := f.pool.Exec(t.Context(), `UPDATE vaults SET archived_at=NULL WHERE vault_id=$1::uuid`, f.vaultID); err != nil {
		t.Fatal(err)
	}
	if got := f.push(t, archived); len(got.Accepted) != 1 || len(got.Rejected) != 0 {
		t.Fatalf("archive refused: %+v", got)
	}
	if ledger := read(); ledger.People[0].ArchivedAt == nil || len(ledger.Entries) != 1 || !ledger.Entries[0].ReadOnly {
		t.Fatalf("archived history lost: %+v", ledger)
	}
	if got := f.push(t, lifecycle(EventPersonUnarchived)); len(got.Accepted) != 1 || len(got.Rejected) != 0 {
		t.Fatalf("restore refused: %+v", got)
	}
	if ledger := read(); ledger.People[0].ArchivedAt != nil || len(ledger.Entries) != 1 || ledger.Entries[0].ReadOnly || ledger.Entries[0].AmountAFN != "35.5" {
		t.Fatalf("restored history changed: %+v", ledger)
	}
}

// The web removes a selection of people in one request. Each removal counts on
// from the one before, and a stranger's change in between refuses the rest.
func TestObservedArchiveOfSeveralPeopleCountsOnFromOneToTheNext(t *testing.T) {
	f := newM1Fixture(t)
	for range 3 {
		seedCreditContact(t, f)
	}
	read := func() *WebLedger {
		t.Helper()
		ledger, err := f.svc.WebLedger(t.Context(), f.accountID, f.deviceID, f.vaultID)
		if err != nil {
			t.Fatal(err)
		}
		return ledger
	}
	remove := func(expected func(int64) int64) *PushResponse {
		t.Helper()
		ledger := read()
		var events []PushEvent
		for _, person := range ledger.People {
			if person.ArchivedAt != nil {
				continue
			}
			ev := f.event(nil)
			ev.EventType, ev.RelationshipID, ev.TargetID = EventPersonArchived, &person.RelationshipID, &person.UserID
			if len(events) > 0 {
				ev.HLC = events[len(events)-1].HLC
				ev.HLC.Logical++
			}
			ev.Payload, _ = json.Marshal(map[string]any{"expected_server_seq": ledger.ServerSeq + expected(int64(len(events)))})
			events = append(events, ev)
		}
		return f.push(t, events...)
	}
	if got := remove(func(int64) int64 { return 0 }); len(got.Accepted) != 1 || len(got.Rejected) != 2 || got.Rejected[0].Reason != rejectPersonChanged {
		t.Fatalf("removals did not count on: %+v", got)
	}
	if got := remove(func(earlier int64) int64 { return earlier }); len(got.Accepted) != 2 || len(got.Rejected) != 0 {
		t.Fatalf("a selection was refused: %+v", got)
	}
	for _, person := range read().People {
		if person.ArchivedAt == nil {
			t.Fatalf("still in the list: %+v", person)
		}
	}
}
