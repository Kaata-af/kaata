package tabs

import (
	"net/http"
	"testing"

	"github.com/google/uuid"
)

func TestSharedReceiptMethod(t *testing.T) {
	f := newHTTPFixture(t)
	created := f.createOverHTTP(t, "")
	path := "/v1/tabs/" + created.Tab.ID
	a := "Bearer " + f.jwtFor(t, f.acctA)
	b := "Bearer " + f.jwtFor(t, f.acctB)
	if r := f.do(t, "POST", path+"/join", b, map[string]any{"token": created.InviteToken, "label": "B"}); r.status != 200 {
		t.Fatalf("join: %d %s", r.status, r.body)
	}
	body := map[string]any{"id": uuid.NewString(), "direction": "a_to_b", "amount": "350.75", "occurred_at_ms": 1756000000000, "receipt_method": "bank"}
	if r := f.do(t, "POST", path+"/entries", a, body); r.status != http.StatusBadRequest || r.json(t)["error_code"] != "invalid_receipt_method" {
		t.Fatalf("sender classified receipt: %d %s", r.status, r.body)
	}
	body["direction"] = "b_to_a"
	body["receipt_method"] = "invalid"
	if r := f.do(t, "POST", path+"/entries", a, body); r.status != http.StatusBadRequest || r.json(t)["error_code"] != "invalid_receipt_method" {
		t.Fatalf("invalid method accepted: %d %s", r.status, r.body)
	}
	body["receipt_method"] = "cash"
	for _, status := range []int{http.StatusCreated, http.StatusOK} {
		r := f.do(t, "POST", path+"/entries", a, body)
		if r.status != status || r.json(t)["entry"].(map[string]any)["receipt_method"] != "cash" {
			t.Fatalf("append: %d %s", r.status, r.body)
		}
	}
	if r := f.do(t, "POST", path+"/entries/"+body["id"].(string)+"/accept", b, map[string]any{}); r.status != http.StatusOK {
		t.Fatalf("accept: %d %s", r.status, r.body)
	}
	r := f.do(t, "GET", path+"?after_rev=0", a, nil)
	rows := r.json(t)["entries"].([]any)
	if len(rows) != 1 || rows[0].(map[string]any)["receipt_method"] != "cash" || rows[0].(map[string]any)["status"] != "accepted" {
		t.Fatalf("receipt lost on pull: %s", r.body)
	}
}
