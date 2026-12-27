package sync

import (
	"encoding/json"
	"testing"

	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func TestWebReleasedPhone(t *testing.T) {
	rel := "rel"
	event := func(kind string, at int64, data string) LedgerEvent {
		return LedgerEvent{EventType: kind, VaultID: "book", TargetID: "ali", RelationshipID: &rel,
			HLC: HLC{PMS: at, DID: "other-device"}, Payload: json.RawMessage(data)}
	}
	for _, tc := range []struct {
		name string
		edit string
		want string
	}{
		{"old archive", "", "+93700000111"},
		{"new number", `{"phone_e164":"+93700000222"}`, "+93700000222"},
		{"cleared before archive", `{"phone_e164":null}`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			events := []LedgerEvent{
				event(EventPersonArchived, 3, "{}"),
				event(EventPersonAdded, 1, `{"user_id":"ali","name":"Ali","phone_e164":"+93700000111"}`),
			}
			if tc.edit != "" {
				events = append(events, event(EventPersonPhoneChanged, 4, `{"phone_e164":null}`),
					event(EventPersonPhoneChanged, 2, tc.edit))
			}
			p, err := ApplyEvents(events)
			if err != nil {
				t.Fatal(err)
			}
			permissions := []string{rolepolicy.PersonEdit}
			view := &WebLedger{VaultID: "book", Permissions: &permissions, DefaultEntryCurrency: "AFN"}
			if err := populateWebLedger(view, &p, events, nil); err != nil {
				t.Fatal(err)
			}
			if len(view.People) != 1 || view.People[0].PhoneE164 != nil || derefStr(view.People[0].ReleasedPhoneE164) != tc.want {
				t.Fatalf("unexpected restore candidate: %+v", view.People)
			}
			view.Permissions = nil
			if len(releasedPhones(view, &p, events)) != 0 {
				t.Fatal("read-only ledger exposed a released phone")
			}
		})
	}
}
