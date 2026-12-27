package shared

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/matee/kaata-backend/internal/rates"
)

type fixedBoards map[string]rates.Board

func (b fixedBoards) Board(_ context.Context, source string) (rates.Board, error) {
	board, ok := b[source]
	if !ok {
		return rates.Board{}, errors.New("no answer")
	}
	return board, nil
}

func TestBillRates(t *testing.T) {
	market := rates.Board{Prices: map[string]rates.Price{"USD/AFN": {Buy: "64.3", Sell: "64.5", At: 1798156951000}}}
	world := rates.Board{Prices: map[string]rates.Price{
		"USD/AFN": {Buy: "66.9", Sell: "66.9", At: 1798150000000},
		"USD/GBP": {Buy: "0.785", Sell: "0.785", At: 1798150000000},
	}}
	ask := func(boards rateBoards, codes string) (int, []rates.Rate, string) {
		t.Helper()
		h := NewHandler(nil, "", "", "")
		if boards != nil {
			h.SetRates(boards)
		}
		w := httptest.NewRecorder()
		h.Rates(w, httptest.NewRequest(http.MethodGet, "/v1/shared/rates?codes="+codes, nil))
		var reply struct{ Rates []rates.Rate }
		_ = json.Unmarshal(w.Body.Bytes(), &reply)
		return w.Code, reply.Rates, w.Header().Get("Cache-Control")
	}
	both := fixedBoards{billMarket: market, rates.World: world}
	code, found, cache := ask(both, "USD,AFN,GBP,AUM,USD")
	if code != http.StatusOK || len(found) != 3 || cache != "public, max-age=300" {
		t.Fatalf("three currencies with a rate make three pairs: %d %+v %q", code, found, cache)
	}
	for _, rate := range found {
		want := rates.World
		if rate.Unit == "USD" && rate.Other == "AFN" {
			want = billMarket
			if rate.Price != "64.4" || rate.At != 1798156951000 {
				t.Fatalf("the middle price with its own time: %+v", rate)
			}
		}
		if rate.Source != want {
			t.Fatalf("every rate says where it is from: %+v", rate)
		}
	}
	// One source is enough, and one that fails takes nothing away from it.
	for _, boards := range []fixedBoards{{billMarket: market}, {rates.World: world}} {
		if code, found, _ := ask(boards, "AFN,USD"); code != http.StatusOK || len(found) != 1 {
			t.Fatalf("one source: %d %+v", code, found)
		}
	}
	for _, boards := range []rateBoards{nil, fixedBoards{}} {
		if code, _, cache := ask(boards, "AFN,USD"); code != http.StatusServiceUnavailable || cache != "no-store" {
			t.Fatalf("no source: %d %q", code, cache)
		}
	}
	for _, codes := range []string{"", "AFN", "AFN,AFN", "AFN,usd", "AFN,%3Cb%3E", "AAA,AAB,AAC,AAD,AAE,AAF,AAG,AAH,AAI,AAJ,AAK,AAL,AAM,AAN,AAO,AAP,AAQ,AAR,AAS,AAT,AAU,AAV,AAW,AAX,AAY"} {
		if code, _, _ := ask(both, codes); code != http.StatusBadRequest {
			t.Fatalf("%q: %d", codes, code)
		}
	}
}
