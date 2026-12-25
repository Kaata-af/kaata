package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func TestHawalaNumberingWire(t *testing.T) {
	want := hawalaNumbering{Revision: 3, hawalaNumberRule: hawalaNumberRule{Count: "partner", Restart: "month",
		Calendar: "miladi", Digits: 8, Sent: "KBL-هرات.1/", Received: "ک"}}
	data, err := json.Marshal(want)
	var got hawalaNumbering
	if err != nil || !parseHawalaNumbering(data, &got) || got != want {
		t.Fatalf("round trip %+v %v", got, err)
	}
	for _, change := range []map[string]any{{"digits": 0}, {"sent": "", "received": ""}, {"received": strings.Repeat("ا", 12)},
		{"revision": 0}, {"count": "book"}, {"restart": "never"}, {"sent": "A"}} {
		if raw := changedJSON(t, data, change); !parseHawalaNumbering(raw, &got) {
			t.Errorf("refused %s", raw)
		}
	}
	for _, change := range []map[string]any{{"revision": -1}, {"revision": nil}, {"count": "currency"}, {"count": ""},
		{"restart": "week"}, {"calendar": "qamari"}, {"digits": -1}, {"digits": 9},
		{"digits": 1.5}, {"digits": "4"}, {"sent": "-"}, {"sent": "-KBL"}, {"sent": "K B"}, {"sent": "K#1"}, {"received": "۱۲"},
		{"received": strings.Repeat("a", 13)}, {"received": nil}, {"note": "x"}} {
		if raw := changedJSON(t, data, change); parseHawalaNumbering(raw, &got) {
			t.Errorf("accepted %s", raw)
		}
	}
}

func changedJSON(t *testing.T, data []byte, change map[string]any) []byte {
	t.Helper()
	var fields map[string]any
	if err := json.Unmarshal(data, &fields); err != nil {
		t.Fatal(err)
	}
	for key, value := range change {
		fields[key] = value
	}
	raw, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestHawalaNumberingAccessAndRevision(t *testing.T) {
	f := newM2Fixture(t)
	owner, vault := f.ownerAcct, f.vaultID
	manager, editor := f.seedAccount(t, "manager@example.test"), f.seedAccount(t, "editor@example.test")
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,can_access_transactions)
		VALUES($1,$2,'manager',$4,NOW(),true),($1,$3,'editor',$4,NOW(),true)`, vault, manager, editor, owner)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Get("/v1/vaults/{vault_id}/hawalas", h.Hawalas)
	router.Put("/v1/vaults/{vault_id}/hawala-numbering", h.HawalaNumbering)
	send := func(actor, method, path string, body []byte, status int, contains string) []byte {
		t.Helper()
		req := httptest.NewRequest(method, "/v1/vaults/"+path, bytes.NewReader(body))
		if actor != "" {
			token, err := auth.SignSession(testJWTSecret, actor, f.anchorDeviceID, "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if contains != "hawala_upgrade_required" {
			req.Header.Set("X-Kaata-Hawala", "5")
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status || !strings.Contains(w.Body.String(), contains) ||
			(actor != "" && w.Header().Get("Cache-Control") != "private, no-store") {
			t.Fatalf("%s %s got %d %s, expected %d %s", method, path, w.Code, w.Body, status, contains)
		}
		return w.Body.Bytes()
	}
	type page struct {
		Numbering *hawalaNumbering `json:"numbering"`
		CanManage bool             `json:"can_manage_numbering"`
	}
	read := func(actor string, manages bool) hawalaNumbering {
		t.Helper()
		var got page
		if err := json.Unmarshal(send(actor, http.MethodGet, vault+"/hawalas", nil, 200, `"records"`), &got); err != nil {
			t.Fatal(err)
		}
		if got.Numbering == nil || got.CanManage != manages {
			t.Fatalf("journal numbering %+v", got)
		}
		return *got.Numbering
	}
	put := func(actor string, n hawalaNumbering, status int, contains string) hawalaNumbering {
		t.Helper()
		body, _ := json.Marshal(n)
		raw := send(actor, http.MethodPut, vault+"/hawala-numbering", body, status, contains)
		var got hawalaNumbering
		if status == 200 {
			if err := json.Unmarshal(raw, &got); err != nil {
				t.Fatal(err)
			}
		}
		return got
	}

	// Without a saved rule the kaata numbers its hawalas as it always did.
	usual := hawalaNumbering{hawalaNumberRule: hawalaNumberRule{Count: "direction", Restart: "never", Calendar: "shamsi"}}
	if read(owner, true) != usual || read(manager, true) != usual || read(editor, false) != usual {
		t.Fatal("unexpected usual numbers")
	}
	rule := usual
	rule.Count, rule.Restart, rule.Digits, rule.Sent = "book", "year", 4, "KBL-"
	body, _ := json.Marshal(rule)
	send("", http.MethodPut, vault+"/hawala-numbering", body, 401, "")
	send(owner, http.MethodPut, vault+"/hawala-numbering", body, 426, "hawala_upgrade_required")
	send(owner, http.MethodPut, "book/hawala-numbering", body, 400, "invalid_hawala_numbering")
	send(owner, http.MethodPut, uuid.NewString()+"/hawala-numbering", body, 403, "vault_unknown")
	send(owner, http.MethodPut, vault+"/hawala-numbering", []byte(`{}`), 400, "invalid_hawala_numbering")
	put(editor, rule, 403, "transaction_forbidden")
	early := rule
	early.Revision = 1
	put(owner, early, 409, "hawala_numbering_conflict")
	saved := put(owner, rule, 200, "")
	if saved.Revision != 1 || saved.hawalaNumberRule != rule.hawalaNumberRule || read(editor, false) != saved {
		t.Fatalf("first save %+v", saved)
	}
	put(manager, rule, 409, "hawala_numbering_conflict")
	next := saved
	next.Count, next.Calendar, next.Sent = "partner", "miladi", ""
	changed := put(manager, next, 200, "")
	put(owner, saved, 409, "hawala_numbering_conflict")
	if changed.Revision != 2 || changed.hawalaNumberRule != next.hawalaNumberRule || read(owner, true) != changed {
		t.Fatalf("second save %+v", changed)
	}

	// A custom role can keep a manager away from the kaata's settings.
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions)
		VALUES($1,$2,'Cashier','manager',ARRAY['entry.create','entry.amend','entry.delete'])`, role, vault)
	exec(`UPDATE vault_members SET custom_role_id=$1 WHERE account_id=$2`, role, manager)
	put(manager, changed, 403, "transaction_forbidden")
	if read(manager, false) != changed {
		t.Fatal("a refused manager still follows the rule")
	}
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, vault)
	put(owner, changed, 403, "")
}

// Hawaladars who keep a book for each partner reach the same number with two
// of them. A kaata that counts any other way still holds each number once.
func TestHawalaNumbersForEachPartner(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	herat, kabul := *people[0].RelationshipID, *people[1].RelationshipID
	count := func(value string) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), `INSERT INTO hawala_numbering(vault_id,revision,data)
			VALUES ($1,1,jsonb_build_object('count',$2::text)) ON CONFLICT (vault_id) DO UPDATE SET data=EXCLUDED.data`,
			f.vaultID, value); err != nil {
			t.Fatal(err)
		}
	}
	sent := func(partner, number string) PushInput {
		in := hawalaRequest(t, f, "", partner)
		in.hawala.Number = number
		return in
	}
	refused := func(in PushInput) {
		t.Helper()
		if _, err := f.svc.PushEvents(t.Context(), in); !errors.Is(err, errHawalaNumber) {
			t.Fatalf("number %s taken twice: %v", in.hawala.Number, err)
		}
	}
	first := sent(herat, "7")
	saveTestHawala(t, f, first, 1)
	refused(sent(kabul, "7"))
	count("book")
	refused(sent(kabul, "7"))
	count("partner")
	refused(sent(herat, "7"))
	second := sent(kabul, "7")
	saveTestHawala(t, f, second, 2)
	// A hawala without a saved partner has its own count too.
	walkIn := sent("", "7")
	saveTestHawala(t, f, walkIn, 3)
	refused(sent("", "7"))
	// What comes from a partner is numbered by that partner.
	received := hawalaRequest(t, f, herat, "")
	received.hawala.Direction, received.hawala.Number = "received", "7"
	saveTestHawala(t, f, received, 4)

	// Moving a hawala to the other partner meets the number there.
	moved := *second.hawala
	moved.Recipient.Relationship = herat
	legs := []testHawalaLeg{{kabul, "AFN", 12345}, {herat, "AFN", -12345}}
	refused(hawalaCorrection(t, f, moved, 2, "edit", legs...))
	moved.Number = "8"
	saveTestHawala(t, f, hawalaCorrection(t, f, moved, 2, "edit", legs...), 5)
	// Its old printed number stays reserved with the first partner only.
	refused(sent(kabul, "7"))
	refused(sent(herat, "8"))
	saveTestHawala(t, f, sent(kabul, "8"), 6)

	// Going back to one count keeps the repeated numbers. Each of these
	// hawalas can still be corrected, and no new one can repeat a number.
	count("direction")
	fixed := *first.hawala
	fixed.Destination = "هرات"
	saveTestHawala(t, f, hawalaCorrection(t, f, fixed, 1, "edit"), 7)
	cancel := hawalaCorrection(t, f, *walkIn.hawala, 3, "cancel")
	saveTestHawala(t, f, cancel, 8)
	refused(sent(kabul, "8"))
	refused(sent("", "7"))
	fixed.Number = "8"
	refused(hawalaCorrection(t, f, fixed, 7, "edit"))
}
