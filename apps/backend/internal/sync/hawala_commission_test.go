package sync

import (
	"bytes"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestHawalaCommissionWire(t *testing.T) {
	in := PushInput{VaultID: uuid.NewString(), AccountID: uuid.NewString(), DeviceID: uuid.NewString()}
	h := hawalaInput{ID: uuid.NewString(), Number: "01", Direction: "sent", Destination: "خوست",
		Sender: hawalaParty{Name: "A"}, Recipient: hawalaParty{Name: "B"}, Currency: "AFN", AmountMinor: 100, OccurredAt: 1}
	data, _ := json.Marshal(h)
	if bytes.Contains(data, []byte("commission")) {
		t.Fatal("a no-fee slip must omit both commission fields")
	}
	verify := func(extra string) bool {
		in.hawala = new(hawalaInput)
		raw := append(bytes.Clone(data[:len(data)-1]), ","+extra+"}"...)
		return parseHawala(raw, in.hawala) && validHawalaEnvelope(in)
	}
	for _, extra := range []string{
		`"commission_minor":1`, `"commission_payer":"sender"`,
		`"commission_minor":null,"commission_payer":"sender"`,
		`"commission_minor":1,"commission_payer":null`,
		`"commission_minor":"1","commission_payer":"sender"`,
		`"commission_minor":0`, `"commission_minor":0,"commission_payer":"sender"`,
		`"commission_minor":-1,"commission_payer":"sender"`,
		`"commission_minor":1.5,"commission_payer":"sender"`,
		`"commission_minor":1,"commission_payer":"agent"`,
		`"commission_minor":1,"commission_payer":""`,
		`"commission_minor":100,"commission_payer":"recipient"`,
		`"commission_minor":101,"commission_payer":"recipient"`,
		`"commission_minor":999999999900,"commission_payer":"sender"`,
		`"commission_minor":9223372036854775807,"commission_payer":"sender"`,
		`"commission_minor":1,"commission_minor":2,"commission_payer":"sender"`,
	} {
		if verify(extra) {
			t.Errorf("accepted %s", extra)
		}
	}
	if !verify(`"commission_minor":99,"commission_payer":"recipient"`) {
		t.Fatal("one minor unit remaining is valid")
	}
	if !verify(`"commission_minor":999999999899,"commission_payer":"sender"`) {
		t.Fatal("maximum allowed sender amount rejected")
	}
}

func TestHawalaCommissionPostings(t *testing.T) {
	_, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	f := &m2Fixture{vaultID: uuid.NewString(), ownerAcct: uuid.NewString(), anchorDeviceID: uuid.NewString(), anchorPriv: key, pms: 10000}
	a, b := uuid.NewString(), uuid.NewString()
	for _, pair := range [][2]string{{a, b}, {a, ""}, {"", b}, {"", ""}} {
		for _, payer := range []string{"sender", "recipient"} {
			in := hawalaRequest(t, f, pair[0], pair[1])
			in.hawala.CommissionMinor, in.hawala.CommissionPayer = 55, payer
			if pair[0] == "" {
				in.hawala.Sender.Relationship, in.hawala.Sender.Settlement = a, "cash"
			}
			if pair[1] == "" {
				in.hawala.Recipient.Relationship, in.hawala.Recipient.Settlement = b, "cash"
			}
			// The cash side is still linked for identity checks, but it can
			// never cause a signed account posting of the fee.
			if payer == "sender" && pair[0] != "" {
				if validHawalaEnvelope(in) {
					t.Fatal("sender posting ignored the commission")
				}
				changeTransfer(t, f, &in.Events[0], map[string]any{"amount_afn": 124})
			}
			if payer == "recipient" && pair[1] != "" {
				if validHawalaEnvelope(in) {
					t.Fatal("recipient posting ignored the commission")
				}
				changeTransfer(t, f, &in.Events[len(in.Events)-1], map[string]any{"amount_afn": 122.90})
			}
			if !validHawalaEnvelope(in) {
				t.Fatalf("rejected %s payment with accounts %v", payer, pair)
			}
			if len(in.Events) != 0 {
				changeTransfer(t, f, &in.Events[0], map[string]any{"commission_minor": 55})
				if validHawalaEnvelope(in) {
					t.Fatal("private commission leaked into a ledger entry")
				}
			}
		}
	}
	ordinary := PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, Transfer: true, Events: transferEvents(t, f, f.ownerAcct, a, b)}
	changeTransfer(t, f, &ordinary.Events[0], map[string]any{"amount_afn": 124})
	if _, ok := decodeTransfer(ordinary); ok {
		t.Fatal("ordinary same-currency transfer accepted unequal amounts")
	}
}

func TestHawalaCommissionChanges(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	a, b := *people[0].RelationshipID, *people[1].RelationshipID
	check := func(sender, recipient int64) {
		t.Helper()
		tx, err := f.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		for rel, want := range map[string]int64{a: sender, b: recipient} {
			if got, err := CreditBalance(ctx, tx, f.vaultID, rel, "AFN"); err != nil || got != want {
				t.Fatalf("balance %s = %d want %d, %v", rel, got, want, err)
			}
		}
	}
	in := hawalaRequest(t, f, a, b)
	in.hawalaVersion = "5"
	in.hawala.CommissionMinor, in.hawala.CommissionPayer = 55, "sender"
	changeTransfer(t, f, &in.Events[0], map[string]any{"amount_afn": 124})
	h := saveTestHawala(t, f, in, 1).hawalaInput
	check(12400, -12345)
	h.CommissionMinor, h.CommissionPayer = 45, "recipient"
	bad := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", -55})
	if _, err := f.svc.PushEvents(ctx, bad); !errors.Is(err, errInvalidHawala) {
		t.Fatalf("partial fee change accepted: %v", err)
	}
	check(12400, -12345)
	edit := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", -55}, testHawalaLeg{b, "AFN", 45})
	saveTestHawala(t, f, edit, 2)
	check(12345, -12300)
	cancel := hawalaCorrection(t, f, h, 2, "cancel", testHawalaLeg{a, "AFN", -12345}, testHawalaLeg{b, "AFN", 12300})
	if !saveTestHawala(t, f, cancel, 3).Cancelled {
		t.Fatal("cancellation not recorded")
	}
	for _, retry := range []PushInput{in, edit, cancel} {
		res, err := f.svc.PushEvents(ctx, retry)
		if err != nil || len(res.Duplicates) != 2 || res.Hawala == nil || res.Hawala.hawalaInput != *retry.hawala {
			t.Fatalf("changed retry: %+v %v", res, err)
		}
	}
	check(0, 0)
}

func TestHawalaCommissionCreditLimit(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	a, b := *people[0].RelationshipID, *people[1].RelationshipID
	// Leaving the owner role resets the grant. Issue a new one afterwards.
	if _, err := f.pool.Exec(t.Context(), `UPDATE vault_members SET role='clerk' WHERE vault_id=$1`, f.vaultID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1`, f.vaultID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,mode,updated_at_ms)
		VALUES ($1,$2,12345,'clerk_block',1)`, f.vaultID, a); err != nil {
		t.Fatal(err)
	}
	in := hawalaRequest(t, f, a, b)
	in.hawala.CommissionMinor, in.hawala.CommissionPayer = 1, "sender"
	changeTransfer(t, f, &in.Events[0], map[string]any{"amount_afn": 123.46})
	requirePairRejected(t, f, in, "credit_limit_exceeded", 2)
	// No number reservation or partial posting on refusal.
	saveTestHawala(t, f, hawalaRequest(t, f, a, b), 1)
}

func TestHawalaCommissionJournalVersion(t *testing.T) {
	f := newM2Fixture(t)
	_, call := hawalaTestAPI(t, f)
	owner := f.ownerAcct
	const createPath, changePath = "/v1/sync/hawala", "/v1/sync/hawala-change"
	journal := "/v1/vaults/" + f.vaultID + "/hawalas"
	cash := hawalaRequest(t, f, "", "")
	history := journal + "/" + cash.hawala.ID + "/history"
	original := *cash.hawala
	cash.hawala.CommissionMinor, cash.hawala.CommissionPayer = 55, "sender"
	call(owner, createPath, &cash, "4", 426)
	call(owner, createPath, &cash, "5", 200)
	call(owner, createPath, &cash, "5", 200)
	cash.hawala.CommissionPayer = "recipient"
	call(owner, createPath, &cash, "5", 409)
	var page hawalaPage
	raw := call(owner, journal, nil, "5", 200)
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Records) != 1 || page.Records[0].CommissionMinor != 55 || page.Records[0].CommissionPayer != "sender" {
		t.Fatalf("fee lost from journal: %s %v", raw, err)
	}
	remove := hawalaCorrection(t, f, original, 1, "edit")
	cash.hawala = &original
	for _, version := range []string{"2", "3", "4"} {
		call(owner, journal, nil, version, 426)
		call(owner, history, nil, version, 426)
		call(owner, changePath, &remove, version, 426)
		call(owner, createPath, &cash, version, 426)
	}
	// Unaffected pages and independent slips remain available to v4.
	safe := hawalaRequest(t, f, "", "")
	safe.hawala.Number = "OLD"
	call(owner, createPath, &safe, "4", 200)
	call(owner, journal+"?after=1", nil, "4", 200)
	call(owner, changePath, &remove, "5", 200)
	call(owner, journal, nil, "4", 200)
	call(owner, history, nil, "4", 426)
	raw = call(owner, history, nil, "5", 200)
	if bytes.Count(raw, []byte("commission_minor")) != 1 || !bytes.Contains(raw, []byte(`"commission_payer":"sender"`)) {
		t.Fatalf("inaccurate fee history: %s", raw)
	}
}
