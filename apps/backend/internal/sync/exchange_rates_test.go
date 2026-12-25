package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/rates"
)

func TestRateSettingsWire(t *testing.T) {
	want := rateSettings{Revision: 3, rateChoice: rateChoice{Source: "sarai-shahzada", Currency: "AFN", Total: true,
		Own: map[string]ownRate{"USD/AFN": {Buy: "67.5", Sell: "67.6", At: 1766700000000}, "USD/IRT": {Buy: "284500", Sell: "284500", At: 1}}}}
	data, err := json.Marshal(want)
	var got rateSettings
	if err != nil || !parseRateSettings(data, &got) || !reflect.DeepEqual(got, want) {
		t.Fatalf("round trip %+v %v", got, err)
	}
	price := func(pair, buy, sell string) map[string]any {
		return map[string]any{"own": map[string]any{pair: map[string]any{"buy": buy, "sell": sell, "at": 5}}}
	}
	for _, change := range []map[string]any{{"source": "off"}, {"source": "own"}, {"source": "world"}, {"source": "da-afg-bank"},
		{"own": map[string]any{}}, {"total": false}, price("IRR/AFN", "0.000023", "0.000024"), price("XAU/AFN", "8900", "8950")} {
		if raw := changedJSON(t, data, change); !parseRateSettings(raw, new(rateSettings)) {
			t.Errorf("refused %s", raw)
		}
	}
	many := map[string]any{}
	for a := 'A'; a <= 'Z'; a++ {
		for b := 'A'; b <= 'H'; b++ {
			many["X"+string(a)+string(b)+"/AFN"] = map[string]any{"buy": "1", "sell": "1", "at": 5}
		}
	}
	for _, change := range []map[string]any{{"revision": -1}, {"revision": nil}, {"source": ""}, {"source": "telegram"}, {"source": nil},
		{"currency": ""}, {"currency": "afn"}, {"currency": "XAU"}, {"total": "yes"}, {"own": nil}, {"own": many}, {"note": "x"},
		price("USD", "1", "1"), price("USD/USD", "1", "1"), price("usd/AFN", "1", "1"), price("USD/AFN", "0", "1"), price("USD/AFN", "0.0", "0.0"),
		price("USD/AFN", "68", "67"), price("USD/AFN", "-1", "1"), price("USD/AFN", "1e3", "1e3"), price("USD/AFN", "۶۷", "۶۸"),
		price("USD/AFN", "", "67"), price("USD/AFN", "067", "067"), price("USD/AFN", "1", "1.1234567890123"),
		{"own": map[string]any{"USD/AFN": map[string]any{"buy": "1", "sell": "1"}}}} {
		if raw := changedJSON(t, data, change); parseRateSettings(raw, new(rateSettings)) {
			t.Errorf("accepted %s", raw)
		}
	}
}

type fakeBoards struct {
	asked  []string
	broken bool
}

func (f *fakeBoards) Board(_ context.Context, source string) (rates.Board, error) {
	f.asked = append(f.asked, source)
	if f.broken {
		return rates.Board{}, errors.New("no storage")
	}
	pair, price := "USD/AFN", rates.Price{Buy: "67.55", Sell: "67.6", Was: "67.4", At: 7}
	if source == rates.World {
		pair, price = "USD/EUR", rates.Price{Buy: "0.93", Sell: "0.93", At: 8}
	}
	return rates.Board{CheckedAt: 9, Prices: map[string]rates.Price{pair: price}}, nil
}

func TestExchangeRatesAreOffUntilSwitchedOn(t *testing.T) {
	f := newM2Fixture(t)
	owner, vault := f.ownerAcct, f.vaultID
	manager, editor, clerk := f.seedAccount(t, "manager@example.test"), f.seedAccount(t, "editor@example.test"), f.seedAccount(t, "clerk@example.test")
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	// Seeing prices needs no access to the kaata's transactions.
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,can_access_transactions)
		VALUES($1,$2,'manager',$5,NOW(),true),($1,$3,'editor',$5,NOW(),false),($1,$4,'clerk',$5,NOW(),false)`,
		vault, manager, editor, clerk, owner)
	boards := &fakeBoards{}
	f.svc.SetRates(boards)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Get("/v1/vaults/{vault_id}/exchange-rates", h.ExchangeRates)
	router.Put("/v1/vaults/{vault_id}/exchange-rates", h.ExchangeRates)
	send := func(actor, method, book string, body any, status int, contains string) exchangeRates {
		t.Helper()
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "/v1/vaults/"+book+"/exchange-rates", bytes.NewReader(raw))
		if actor != "" {
			token, err := auth.SignSession(testJWTSecret, actor, f.anchorDeviceID, "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status || !strings.Contains(w.Body.String(), contains) ||
			(actor != "" && w.Header().Get("Cache-Control") != "private, no-store") {
			t.Fatalf("%s got %d %s, expected %d %s", method, w.Code, w.Body, status, contains)
		}
		var got exchangeRates
		if status == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
		}
		return got
	}
	get := func(actor string) exchangeRates {
		t.Helper()
		return send(actor, http.MethodGet, vault, nil, 200, `"settings"`)
	}
	put := func(actor string, in rateSettings, status int, contains string) exchangeRates {
		t.Helper()
		return send(actor, http.MethodPut, vault, in, status, contains)
	}
	ledger := func(actor string) *webRateChoice {
		t.Helper()
		view, err := f.svc.WebLedger(t.Context(), actor, f.anchorDeviceID, vault)
		if err != nil {
			t.Fatal(err)
		}
		return view.ExchangeRates
	}

	off := get(owner)
	if off.Settings.Revision != 0 || off.Settings.Source != "off" || off.Settings.Own == nil || !off.CanManage || off.Market != nil || off.World != nil {
		t.Fatalf("before anyone decided: %+v", off)
	}
	if choice := ledger(owner); choice == nil || *choice != (webRateChoice{Source: "off"}) {
		t.Fatalf("ledger: %+v", choice)
	}
	want := rateSettings{rateChoice: rateChoice{Source: "own", Currency: "AFN", Own: map[string]ownRate{"USD/AFN": {Buy: "67", Sell: "68", At: 5}}}}
	send("", http.MethodGet, vault, nil, 401, "")
	send(owner, http.MethodGet, "book", nil, 400, "invalid_exchange_rates")
	send(owner, http.MethodPut, vault, map[string]any{}, 400, "invalid_exchange_rates")
	send(owner, http.MethodGet, uuid.NewString(), nil, 403, "vault_unknown")
	put(editor, want, 403, "transaction_forbidden")
	if got := put(owner, want, 200, ""); got.Settings.Revision != 1 || !maps.Equal(got.Settings.Own, want.Own) || got.Market != nil || got.World != nil {
		t.Fatalf("own prices: %+v", got)
	}
	if len(boards.asked) != 0 {
		t.Fatalf("asked %v for a kaata that follows no market", boards.asked)
	}

	put(manager, want, 409, "exchange_rates_conflict")
	want.Revision, want.Source, want.Total = 1, "sarai-shahzada", true
	got := put(manager, want, 200, "")
	if got.Settings.Revision != 2 || !got.CanManage || got.Market == nil || got.Market.Prices["USD/AFN"].Was != "67.4" ||
		got.World == nil || got.World.PerDollar["EUR"] != "0.93" || got.World.CheckedAt != 9 || got.World.At != 8 {
		t.Fatalf("followed market: %+v", got)
	}
	if got := get(editor); got.CanManage || got.Settings.Source != "sarai-shahzada" || got.Market == nil {
		t.Fatalf("editor: %+v", got)
	}
	if choice := ledger(editor); *choice != (webRateChoice{Revision: 2, Source: "sarai-shahzada"}) {
		t.Fatalf("ledger: %+v", choice)
	}
	boards.asked = nil
	want.Revision, want.Source = 2, rates.World
	if got := put(owner, want, 200, ""); got.Market != nil || got.World == nil || !slices.Equal(boards.asked, []string{rates.World}) {
		t.Fatalf("world rates: %+v after %v", got, boards.asked)
	}
	boards.broken = true
	send(owner, http.MethodGet, vault, nil, 503, "")
	boards.broken = false

	// A member who sees only some customers gets neither the prices nor a hint of them.
	limited := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,hide_totals)
		VALUES($1,$2,'Counter','clerk',ARRAY['entry.create'],true)`, limited, vault)
	if get(clerk).CanManage {
		t.Fatal("a clerk can manage")
	}
	exec(`UPDATE vault_members SET custom_role_id=$1 WHERE account_id=$2`, limited, clerk)
	if choice := ledger(clerk); choice != nil {
		t.Fatalf("limited ledger: %+v", choice)
	}
	send(clerk, http.MethodGet, vault, nil, 403, "")

	// A custom role can keep a manager away from the kaata's settings.
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions)
		VALUES($1,$2,'Cashier','manager',ARRAY['entry.create','entry.amend','entry.delete'])`, role, vault)
	exec(`UPDATE vault_members SET custom_role_id=$1 WHERE account_id=$2`, role, manager)
	want.Revision = 3
	put(manager, want, 403, "transaction_forbidden")
	if get(manager).CanManage {
		t.Fatal("a refused manager can manage")
	}
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, vault)
	put(owner, want, 403, "")
}
