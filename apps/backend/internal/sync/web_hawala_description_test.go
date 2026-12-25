package sync

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestWebHawalaDescriptionHistory(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	a, b := *people[0].RelationshipID, *people[1].RelationshipID
	original := hawalaRequest(t, f, a, b)
	h := saveTestHawala(t, f, original, 1).hawalaInput
	want := map[string]WebHawalaDescription{
		original.Events[0].EventID: {"Ali", "Farid", true, true, "خوست", "", h.Number},
		original.Events[1].EventID: {"Ali", "Farid", true, true, "خوست", "", h.Number},
	}

	// A metadata-only correction doesn't rewrite earlier postings. The next
	// edit releases both old legs, changes currency and puts one side on cash.
	h.Recipient.Name, h.Destination = "Before move", "کابل"
	saveTestHawala(t, f, hawalaCorrection(t, f, h, 1, "edit"), 2)
	h.Recipient.Name, h.Recipient.Settlement, h.Currency = "After move", "cash", "USD"
	h.Destination, h.District, h.Number = "هرات", "انجیل", h.Number+"-2"
	move := hawalaCorrection(t, f, h, 2, "edit", testHawalaLeg{a, "AFN", -12345},
		testHawalaLeg{b, "AFN", 12345}, testHawalaLeg{a, "USD", 12345})
	saveTestHawala(t, f, move, 3)
	want[move.Events[0].EventID] = WebHawalaDescription{"Ali", "Before move", true, true, "کابل", "", h.Number}
	want[move.Events[1].EventID] = WebHawalaDescription{"Ali", "Before move", true, true, "کابل", "", h.Number}
	want[move.Events[2].EventID] = WebHawalaDescription{"Ali", "After move", true, false, "هرات", "انجیل", h.Number}

	h.AmountMinor, h.Recipient.Name = 12000, "Reduced"
	reduce := hawalaCorrection(t, f, h, 3, "edit", testHawalaLeg{a, "USD", -345})
	saveTestHawala(t, f, reduce, 4)
	want[reduce.Events[0].EventID] = WebHawalaDescription{"Ali", "Reduced", true, false, "هرات", "انجیل", h.Number}

	// Two linked contacts switch payment methods in the same currency.
	h.Sender.Settlement, h.Recipient.Settlement, h.Recipient.Name = "cash", "ledger", "On account"
	switchSides := hawalaCorrection(t, f, h, 4, "edit", testHawalaLeg{a, "USD", -12000}, testHawalaLeg{b, "USD", -12000})
	saveTestHawala(t, f, switchSides, 5)
	want[switchSides.Events[0].EventID] = WebHawalaDescription{"Ali", "Reduced", true, false, "هرات", "انجیل", h.Number}
	want[switchSides.Events[1].EventID] = WebHawalaDescription{"Ali", "On account", false, true, "هرات", "انجیل", h.Number}
	cancel := hawalaCorrection(t, f, h, 5, "cancel", testHawalaLeg{b, "USD", 12000})
	saveTestHawala(t, f, cancel, 6)
	want[cancel.Events[0].EventID] = WebHawalaDescription{"Ali", "On account", false, true, "هرات", "انجیل", h.Number}

	// Opening a later shared period moves one customer's private postings
	// into the other array. It does not turn them into shared entries.
	tab := uuid.NewString()
	if _, err := f.pool.Exec(ctx, `INSERT INTO tabs(id,currency,closed_at,closed_by) VALUES($1,'USD',NOW(),'a')`, tab); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id)
		VALUES ($1,'a',$2,$3,$4,$5)`, tab, uuid.NewString(), f.ownerAcct, f.vaultID, b); err != nil {
		t.Fatal(err)
	}
	view, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.Entries) == 0 || len(view.SharedPrivateEntries) == 0 {
		t.Fatalf("expected both private arrays, got %+v, %v", view, err)
	}
	for _, entry := range append(view.Entries, view.SharedPrivateEntries...) {
		expected, ok := want[entry.CurrentEventID]
		if !ok || entry.HawalaDescription == nil || *entry.HawalaDescription != expected {
			t.Fatalf("leg %s: got %+v, want %+v", entry.CurrentEventID, entry.HawalaDescription, expected)
		}
		delete(want, entry.CurrentEventID)
	}
	if len(want) != 0 {
		t.Fatalf("missing postings: %+v", want)
	}

	// A missing revision cannot be substituted by the current head or
	// creation, including when an edit reversed that revision's old account.
	if _, err := f.pool.Exec(ctx, `DELETE FROM book_hawala_history WHERE vault_id=$1 AND revision=4`, f.vaultID); err != nil {
		t.Fatal(err)
	}
	view, err = f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil {
		t.Fatal(err)
	}
	missing := 0
	for _, entry := range view.Entries {
		if entry.CurrentEventID == reduce.Events[0].EventID || entry.CurrentEventID == switchSides.Events[0].EventID {
			if entry.HawalaDescription != nil || entry.Note == nil || *entry.Note != "اصلاح حواله #"+h.Number {
				t.Fatalf("missing history changed a note or guessed a description: %+v", entry)
			}
			missing++
		}
	}
	if missing != 2 {
		t.Fatal("ledger postings lost with their history")
	}
}

func TestWebHawalaDescriptionAccess(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	in := hawalaRequest(t, f, *people[0].RelationshipID, "")
	in.hawala.Recipient.Name = "Walk-in recipient"
	in.hawala.Recipient.FatherName, in.hawala.Address = "Private father", "Private address"
	in.hawala.CommissionMinor, in.hawala.CommissionPayer = 10, "recipient"
	saveTestHawala(t, f, in, 1)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	check := func(account string, visible bool) {
		t.Helper()
		res := webLedgerRequest(t, NewHandler(f.svc), account, uuid.NewString(), f.vaultID)
		body := res.Body.String()
		var reply struct {
			Entries []struct {
				Note        string          `json:"note"`
				Description json.RawMessage `json:"hawala_description"`
			} `json:"entries"`
		}
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &reply) != nil || len(reply.Entries) != 1 ||
			reply.Entries[0].Note != "حواله #"+in.hawala.Number {
			t.Fatalf("signed reference missing: %d %s", res.Code, body)
		}
		if !visible {
			if reply.Entries[0].Description != nil || strings.Contains(body, in.hawala.Recipient.Name) {
				t.Fatalf("private recipient exposed: %s", body)
			}
			return
		}
		if string(reply.Entries[0].Description) != `{"sender":"Ali","recipient":"Walk-in recipient","sender_account":true,"recipient_account":false,"destination":"خوست","number":"`+in.hawala.Number+`"}` {
			t.Fatalf("unexpected private detail: %s", body)
		}
		for _, forbidden := range []string{in.hawala.Sender.Phone, in.hawala.Recipient.FatherName, in.hawala.Address, "commission_minor", "commission_payer"} {
			if strings.Contains(body, forbidden) {
				t.Fatalf("unexpected private journal field %q", forbidden)
			}
		}
	}
	check(f.ownerAcct, true)
	viewer := f.seedAccount(t, "ledger-viewer@example.test")
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
		VALUES($1,$2,'viewer',$3,NOW())`, f.vaultID, viewer, f.ownerAcct)
	check(viewer, false)
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE account_id=$1`, viewer)
	check(viewer, true)
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,hide_members)
		VALUES($1,$2,'Limited','viewer','{}',true)`, role, f.vaultID)
	exec(`UPDATE vault_members SET custom_role_id=$2 WHERE account_id=$1`, viewer, role)
	check(viewer, false)
	exec(`UPDATE vault_members SET custom_role_id=NULL, can_access_transactions=false WHERE account_id=$1`, viewer)
	check(viewer, false)
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, f.vaultID)
	check(f.ownerAcct, false)
}
