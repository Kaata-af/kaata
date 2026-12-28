package sync

import (
	"crypto/ed25519"
	"crypto/rand"
	"testing"

	"github.com/google/uuid"
)

func (f *m2Fixture) signedOutSQL(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.pool.Exec(t.Context(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func (f *m2Fixture) pushFromPhone(t *testing.T, account, device string, event PushEvent) *PushResponse {
	t.Helper()
	result, err := f.svc.PushEvents(t.Context(), PushInput{
		AccountID: account, DeviceID: device, VaultID: f.vaultID, Events: []PushEvent{event},
	})
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func (f *m2Fixture) signedOutEntry(t *testing.T, device, rel string, priv ed25519.PrivateKey) PushEvent {
	t.Helper()
	id := uuid.NewString()
	e := f.membershipEvent(EventEntryCreated, device, "", id, map[string]any{
		"entry_id": id, "relationship_id": rel, "type": "debt", "amount_afn": 17, "occurred_at_ms": f.pms,
	})
	e.RelationshipID = &rel
	f.signEvent(t, &e, priv)
	return e
}

func (f *m2Fixture) signBackIn(t *testing.T, account, device string, priv ed25519.PrivateKey) PushEvent {
	t.Helper()
	id := uuid.NewString()
	bind := f.membershipEvent("account_bound", device, account, uuid.NewString(), map[string]any{
		"account_id": account, "retroactive_through_event_id": id,
	})
	bind.EventID = id
	f.signEvent(t, &bind, priv)
	requireAccepted(t, f.pushFromPhone(t, account, device, bind), 1)
	return bind
}

// The original owner's device can be registered with the account without
// a vault_device_added. A published phone sends no second account_bound.
func TestSignedOutAnchorRetriesUnchanged(t *testing.T) {
	f := newM2Fixture(t)
	first := f.signBackIn(t, f.ownerAcct, f.anchorDeviceID, f.anchorPriv)
	person := f.numberedCustomer(t, "25")
	person.ActorAccountID = nil
	f.signEvent(t, &person, f.anchorPriv)
	entry := f.signedOutEntry(t, f.anchorDeviceID, *person.RelationshipID, f.anchorPriv)
	other := f.signedOutEntry(t, f.anchorDeviceID, *person.RelationshipID, f.anchorPriv)
	mutate := func(base PushEvent, kind string, payload map[string]any) PushEvent {
		e := f.membershipEvent(kind, f.anchorDeviceID, "", *base.TargetID, payload)
		e.RelationshipID = base.RelationshipID
		f.signEvent(t, &e, f.anchorPriv)
		return e
	}
	amend := mutate(entry, EventEntryAmended, map[string]any{"changes": map[string]any{"amount_afn": 42}})
	remove := mutate(other, EventEntryDeleted, map[string]any{})
	batch := []PushEvent{person, entry, other, amend, remove}
	if got := f.pushAs(t, f.ownerAcct, batch...); len(got.Rejected) != len(batch) {
		t.Fatal("anchor without install proof", got)
	}
	f.signedOutSQL(t, `INSERT INTO installs(install_id,account_id) VALUES ($1,$2)`, f.anchorDeviceID, f.ownerAcct)
	f.signedOutSQL(t, `INSERT INTO device_keys(install_id,ed25519_pubkey) VALUES ($1,$2)`, f.anchorDeviceID, []byte(f.anchorPub))
	requireAccepted(t, f.pushAs(t, f.ownerAcct, batch...), len(batch))
	if got := f.pushAs(t, f.ownerAcct, batch...); len(got.Duplicates) != len(batch) {
		t.Fatal(got)
	}
	pull, err := f.svc.PullEvents(t.Context(), PullInput{AccountID: f.ownerAcct, VaultID: f.vaultID, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	assertSignedRoundTrip(t, f, append([]PushEvent{first}, batch...), pull.Events)
	view, err := f.svc.WebLedger(t.Context(), f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.People) != 1 || view.People[0].CustomerNumber != "25" {
		t.Fatal(err, view)
	}
	visible := 0
	for _, e := range view.Entries {
		if !e.IsDeleted {
			visible++
			if e.ID != *entry.TargetID || e.AmountAFN != "42" {
				t.Fatal(e)
			}
		}
	}
	if visible != 1 {
		t.Fatal(view.Entries)
	}
}

func (f *m2Fixture) signedOutEditor(t *testing.T) (string, string, ed25519.PrivateKey) {
	t.Helper()
	account, device := f.seedAccount(t, "editor@example.test"), uuid.NewString()
	key, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	f.signedOutSQL(t, `INSERT INTO vault_members(vault_id,account_id,role,accepted_at) VALUES ($1,$2,'editor',NOW())`, f.vaultID, account)
	f.signedOutSQL(t, `INSERT INTO vault_devices(vault_id,device_id,account_id,device_pubkey,added_at_ms) VALUES($1,$2,$3,$4,$5)`, f.vaultID, device, account, []byte(key), f.pms)
	return account, device, priv
}

func TestSignedOutTwoMembers(t *testing.T) {
	f := newM2Fixture(t)
	person := f.numberedCustomer(t, "12")
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	helper, device, priv := f.signedOutEditor(t)
	first := f.signedOutEntry(t, device, *person.RelationshipID, priv)
	second := f.signedOutEntry(t, device, *person.RelationshipID, priv)
	admin := f.membershipEvent(EventVaultSettingSet, device, "", f.vaultID, map[string]any{"key": "name", "value": "refuse"})
	f.signEvent(t, &admin, priv)
	f.signBackIn(t, f.ownerAcct, f.anchorDeviceID, f.anchorPriv)
	// Even an old phone with no second binding may act as itself only.
	requireAccepted(t, f.pushFromPhone(t, helper, device, first), 1)
	if got := f.pushFromPhone(t, helper, device, admin); len(got.Rejected) != 1 || got.Rejected[0].CurrentRole != "editor" {
		t.Fatal(got)
	}
	f.signBackIn(t, helper, device, priv)
	requireAccepted(t, f.pushFromPhone(t, helper, device, second), 1)
	// Check the resolver too, so a successful signature fallback cannot hide
	// selection of the owner's earlier binding.
	bound, found, err := f.svc.ResolveBoundActor(t.Context(), uuid.MustParse(f.vaultID), uuid.MustParse(second.EventID), second.HLC.PhysicalMS, 0, uuid.MustParse(device))
	if err != nil || !found || bound.String() != helper {
		t.Fatal("wrong binding", err)
	}
	if got := f.pushFromPhone(t, helper, device, admin); len(got.Rejected) != 1 {
		t.Fatal("editor borrowed owner's role", got)
	}
}

func TestSignedOutProofIsNarrow(t *testing.T) {
	for _, scenario := range []string{"removed", "reregistered", "other_account", "older_role", "unsigned", "tampered", "unbound_install", "transferred", "other_device", "before_registration", "other_binding"} {
		t.Run(scenario, func(t *testing.T) {
			f := newM2Fixture(t)
			editor, device, priv := f.signedOutEditor(t)
			key := []byte(priv.Public().(ed25519.PublicKey))
			f.signedOutSQL(t, `INSERT INTO installs(install_id,account_id) VALUES ($1,$2)`, device, editor)
			f.signedOutSQL(t, `INSERT INTO device_keys(install_id,ed25519_pubkey) VALUES ($1,$2)`, device, key)
			person := f.numberedCustomer(t, "17")
			person.HLC.DeviceID = device
			person.ActorAccountID = nil
			f.signEvent(t, &person, priv)
			pusher := editor
			switch scenario {
			case "removed":
				f.signedOutSQL(t, `UPDATE vault_devices SET removed_at_ms=$2 WHERE device_id=$1`, device, f.pms)
			case "reregistered":
				f.signedOutSQL(t, `UPDATE installs SET account_id=$2 WHERE install_id=$1`, device, f.ownerAcct)
			case "other_account":
				pusher = f.ownerAcct
			case "older_role":
				// A promotion after the event does not undo a demotion before it.
				f.signedOutSQL(t, `INSERT INTO vault_audit_log(vault_id,target_id,kind,payload,occurred_at)
                    VALUES ($1,$2,'role_changed','{"to":"viewer"}',to_timestamp(($3::bigint-1)/1000.0)),
                           ($1,$2,'role_changed','{"to":"editor"}',to_timestamp(($3::bigint+1)/1000.0))`, f.vaultID, editor, f.pms)
			case "unsigned":
				person.EventSigB64 = nil
			case "tampered":
				person.EventID = uuid.NewString()
			case "unbound_install":
				f.signedOutSQL(t, `DELETE FROM vault_devices WHERE device_id=$1`, device)
			case "transferred":
				f.signedOutSQL(t, `INSERT INTO vault_audit_log(vault_id,target_id,kind,payload) VALUES($1,$2,'ownership_transferred','{}')`, f.vaultID, f.ownerAcct)
			case "other_device":
				person.HLC.DeviceID = uuid.NewString()
				f.signEvent(t, &person, priv)
			case "before_registration":
				f.signedOutSQL(t, `UPDATE vault_devices SET added_at_ms=$2 WHERE device_id=$1`, device, f.pms+1)
			case "other_binding":
				f.signBackIn(t, f.ownerAcct, device, priv)
			}
			got := f.pushFromPhone(t, pusher, device, person)
			if len(got.Rejected) != 1 || len(got.Accepted) != 0 {
				t.Fatal("unexpected admission", got)
			}
		})
	}
}
