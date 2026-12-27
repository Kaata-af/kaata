package sync

import (
	"encoding/json"
	"slices"
	"sort"

	"github.com/matee/kaata-backend/internal/rolepolicy"
)

// The ordinary phone field must stay empty while the number is free. Only
// editors of this book need the previous number to prepare a signed restore.
func releasedPhones(view *WebLedger, p *Projection, events []LedgerEvent) map[string]*string {
	if view.Permissions == nil || !slices.Contains(*view.Permissions, rolepolicy.PersonEdit) {
		return nil
	}
	history := map[string][]*LedgerEvent{}
	for _, rel := range p.Relationships {
		user := p.Users[rel.UserBID]
		if rel.VaultID == view.VaultID && rel.ArchivedAt != nil && user != nil && user.PhoneE164 == nil {
			history[user.ID] = nil
		}
	}
	if len(history) == 0 {
		return nil
	}
	for i := range events {
		e := &events[i]
		if _, needed := history[e.TargetID]; !needed || e.VaultID != view.VaultID {
			continue
		}
		switch e.EventType {
		case EventPersonAdded, EventPersonPhoneChanged, EventPersonArchived, EventPersonUnarchived:
			history[e.TargetID] = append(history[e.TargetID], e)
		}
	}
	out := map[string]*string{}
	for id, rows := range history {
		sort.SliceStable(rows, func(i, j int) bool { return CompareHLC(rows[i].HLC, rows[j].HLC) < 0 })
		active := map[string]bool{}
		removed := false
		for _, e := range rows {
			switch e.EventType {
			case EventPersonArchived:
				delete(active, derefStr(e.RelationshipID))
				removed = len(active) == 0
			case EventPersonUnarchived:
				active[derefStr(e.RelationshipID)] = true
				removed = false
			case EventPersonAdded, EventPersonPhoneChanged:
				if e.EventType == EventPersonAdded {
					active[derefStr(e.RelationshipID)] = true
					removed = false
				}
				var change personPhoneChangedPayload
				// A null after the archive is the phone's companion release.
				// A null while active is a deliberate edit and must win.
				if json.Unmarshal(e.Payload, &change) == nil && (!removed || change.PhoneE164 != nil) {
					out[id] = change.PhoneE164
				}
			}
		}
		if !removed {
			delete(out, id)
		}
	}
	return out
}
