package sync

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"
)

func TestHawalaPageBoundaries(t *testing.T) {
	hawala, change, device := uuid.NewString(), uuid.NewString(), uuid.NewString()
	payload := func(id, mutation string, count int) []byte {
		raw, err := json.Marshal(map[string]any{"hawala_id": id, "hawala_change_id": mutation, "hawala_change_count": count})
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	group := func(n int) []PulledEvent {
		events := make([]PulledEvent, n)
		for i := range events {
			events[i] = PulledEvent{ServerSeq: int64(10 + i), DeviceID: device, EventType: EventEntryCreated,
				Payload: payload(hawala, change, n)}
		}
		return events
	}
	for n := 1; n <= 4; n++ {
		events := append(group(n), PulledEvent{ServerSeq: int64(10 + n), EventType: EventEntryCreated,
			DeviceID: device, Payload: payload(hawala, uuid.NewString(), n)})
		for limit := 1; limit <= n; limit++ {
			if got := len(trimTransferPage(events, limit)); got != n {
				t.Fatalf("leading %d-leg change at limit %d returned %d", n, limit, got)
			}
			prefix := append([]PulledEvent{{ServerSeq: 9, EventType: EventPersonAdded}}, events...)
			if got := len(trimTransferPage(prefix, limit)); got != 1 {
				t.Fatalf("split %d-leg change at limit %d returned %d", n, limit, got)
			}
		}
	}
	// No malformed or unrelated metadata can grow a page beyond the limit.
	for name, mutate := range map[string]func([]PulledEvent){
		"other hawala":   func(e []PulledEvent) { e[1].Payload = payload(uuid.NewString(), change, 4) },
		"other change":   func(e []PulledEvent) { e[1].Payload = payload(hawala, uuid.NewString(), 4) },
		"other author":   func(e []PulledEvent) { e[1].DeviceID = uuid.NewString() },
		"other kind":     func(e []PulledEvent) { e[2].EventType = EventEntryAmended },
		"sequence gap":   func(e []PulledEvent) { e[3].ServerSeq++ },
		"count mismatch": func(e []PulledEvent) { e[3].Payload = payload(hawala, change, 3) },
		"bad JSON":       func(e []PulledEvent) { e[2].Payload = []byte("{") },
		"invalid count": func(e []PulledEvent) {
			for i := range e {
				e[i].Payload = payload(hawala, change, 5)
			}
		},
		"invalid ID": func(e []PulledEvent) {
			for i := range e {
				e[i].Payload = payload(hawala, "", 4)
			}
		},
	} {
		events := group(4)
		mutate(events)
		if got := len(trimTransferPage(events, 1)); got != 1 {
			t.Fatalf("%s returned %d events", name, got)
		}
	}
	if got := len(trimTransferPage(group(4)[:3], 1)); got != 1 {
		t.Fatalf("incomplete group expanded page to %d", got)
	}
}

func TestHawalaPagingPreservesSignedChanges(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	a, b := *people[0].RelationshipID, *people[1].RelationshipID
	creation := hawalaRequest(t, f, a, b)
	h := saveTestHawala(t, f, creation, 1).hawalaInput
	h.Currency, h.AmountMinor = "USD", 2500
	edit := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", -12345}, testHawalaLeg{b, "AFN", 12345},
		testHawalaLeg{a, "USD", 2500}, testHawalaLeg{b, "USD", -2500})
	saveTestHawala(t, f, edit, 2)
	cancel := hawalaCorrection(t, f, h, 2, "cancel", testHawalaLeg{a, "USD", -2500}, testHawalaLeg{b, "USD", 2500})
	saveTestHawala(t, f, cancel, 3)
	all := append(append(creation.Events, edit.Events...), cancel.Events...)
	for limit := 1; limit <= 9; limit++ {
		sizes := []int{2, 4, 2}
		if limit >= 8 {
			sizes = []int{8}
		} else if limit >= 6 {
			sizes = []int{6, 2}
		}
		in := PullInput{VaultID: f.vaultID, AccountID: f.ownerAcct, AfterServerSeq: 2, Limit: limit}
		offset := 0
		for _, size := range sizes {
			page, err := f.svc.PullEvents(t.Context(), in)
			if err != nil || len(page.Events) != size || page.NextAfterServerSeq != in.AfterServerSeq+int64(size) ||
				(!page.HasMore && offset+size < len(all)) {
				t.Fatalf("limit %d after %d: unexpected page %+v %v", limit, in.AfterServerSeq, page, err)
			}
			assertPreservedSignedEvents(t, f.vaultID, all[offset:offset+size], page.Events)
			in.AfterServerSeq = page.NextAfterServerSeq
			offset += size
		}
		tip, err := f.svc.PullEvents(t.Context(), in)
		if err != nil || len(tip.Events) != 0 || tip.HasMore || tip.NextAfterServerSeq != in.AfterServerSeq {
			t.Fatalf("limit %d at tip: %+v %v", limit, tip, err)
		}
	}
}
