package rates

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/matee/kaata-backend/internal/testutil"
)

const (
	kabulBoard = `{"market_dropdown":[],"default_market_rates":{"market_slug":"sarai-shahzada","rates":[
	 {"currency":"USDAFN","buy_rate":"67.55","sell_rate":"67.60","created_at":"2026-12-24T11:39:45.000000Z"},
	 {"currency":"USDAFN","buy_rate":"1.00","sell_rate":"1.00","created_at":"2026-12-24T11:39:45.000000Z"},
	 {"currency":"PKRAFN","buy_rate":236,"sell_rate":236,"created_at":"2099-01-01T00:00:00Z"},
	 {"currency":"IRRAFN","buy_rate":"0.23","sell_rate":"0.24","created_at":"2026-12-21T07:16:34.000000Z"},
	 {"currency":"EURAFN","buy_rate":"722.0","sell_rate":"724.0","created_at":"2026-12-21T07:17:28.000000Z"},
	 {"currency":"GBPAFN","buy_rate":"86.30","sell_rate":"86.00","created_at":"2026-12-15T07:08:54.000000Z"},
	 {"currency":"SARAFN","buy_rate":"N/A","sell_rate":null,"created_at":""},
	 {"currency":"AFNAFN","buy_rate":"1","sell_rate":"1","created_at":""},
	 {"currency":"AEDAFN","buy_rate":"18.39","sell_rate":"18.41","created_at":"yesterday"}]}}`
	heratBoard = `{"default_market_rates":{"market_slug":"khorasan-market","rates":[
	 {"currency":"USDIRR","buy_rate":"284500.00","sell_rate":"285000.00","created_at":"2026-12-22T08:22:59.000000Z"}]}}`
	// The central bank's toman once stood at 0.10 to 0.70.
	bankBoard = `{"default_market_rates":{"market_slug":"da-afg-bank","rates":[
	 {"currency":"IRRAFN","buy_rate":"0.10","sell_rate":"0.70","created_at":"2026-12-22T10:30:05.000000Z"}]}}`
	worldBoard = `{"result":"success","base_code":"USD","time_last_update_unix":1798156951,
	 "rates":{"USD":1,"AFN":66.966216,"PKR":278.5,"IRR":2070000.5,"EUR":0.9345,"AED":3.6725,"GBP":0.785,"SAR":3.75,"bad":1,"XXX":0}}`
)

type source struct {
	*httptest.Server
	asked  atomic.Int32
	answer atomic.Pointer[func(http.ResponseWriter, *http.Request)]
}

func newSource(t *testing.T, answer func(http.ResponseWriter, *http.Request)) *source {
	t.Helper()
	s := &source{}
	s.answer.Store(&answer)
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.asked.Add(1)
		if agent := r.UserAgent(); strings.Contains(strings.ToLower(agent), "kaata") || r.Header.Get("Authorization") != "" {
			t.Errorf("the request says who asks: %q", agent)
		}
		(*s.answer.Load())(w, r)
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *source) say(status int, body string) {
	answer := reply(status, body)
	s.answer.Store(&answer)
}

func reply(status int, body string) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}
}

func boards(w http.ResponseWriter, r *http.Request) {
	body := map[string]string{"/sarai-shahzada": kabulBoard, "/khorasan-market": heratBoard, "/da-afg-bank": bankBoard}[r.URL.Path]
	reply(http.StatusOK, body)(w, r)
}

func newTestService(t *testing.T) (*Service, *source, *source, *pgxpool.Pool) {
	t.Helper()
	pool := testutil.ConnectTestDB(t)
	market, world := newSource(t, boards), newSource(t, reply(http.StatusOK, worldBoard))
	s := NewService(pool)
	s.marketURL, s.worldURL = market.URL+"/", world.URL
	return s, market, world, pool
}

func board(t *testing.T, s *Service, source string) Board {
	t.Helper()
	b, err := s.Board(t.Context(), source)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func later(t *testing.T, pool *pgxpool.Pool, minutes int) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), `UPDATE rate_sources SET checked_at=checked_at-$1*interval '1 minute',
		answered_at=answered_at-$1*interval '1 minute'`, minutes); err != nil {
		t.Fatal(err)
	}
}

func TestMarketPricesAreForOneUnit(t *testing.T) {
	s, _, _, _ := newTestService(t)
	kabul := board(t, s, "sarai-shahzada")
	for pair, want := range map[string]string{
		"USD/AFN": "67.55 67.6", "PKR/AFN": "0.236 0.236", "IRT/AFN": "0.00023 0.00024", "AED/AFN": "18.39 18.41",
	} {
		if got := kabul.Prices[pair].Buy + " " + kabul.Prices[pair].Sell; got != want {
			t.Errorf("%s = %s, want %s", pair, got, want)
		}
	}
	// Left out: ten times too high, buys for more than it sells, and no price.
	if len(kabul.Prices) != 4 {
		t.Errorf("prices: %+v", kabul.Prices)
	}
	if at := kabul.Prices["USD/AFN"].At; at != time.Date(2026, 12, 24, 11, 39, 45, 0, time.UTC).UnixMilli() {
		t.Errorf("quoted at %d", at)
	}
	if at := kabul.Prices["PKR/AFN"].At; at > time.Now().Add(time.Minute).UnixMilli() {
		t.Errorf("a price from the future: %d", at)
	}
	if kabul.Failed || time.Since(time.UnixMilli(kabul.CheckedAt)) > time.Minute {
		t.Errorf("checked: %+v", kabul)
	}
	if got := board(t, s, "khorasan-market").Prices["USD/IRT"]; got.Buy != "284500" || got.Sell != "285000" {
		t.Errorf("dollar in toman: %+v", got)
	}
	if bank := board(t, s, "da-afg-bank"); len(bank.Prices) != 0 || !bank.Failed {
		t.Errorf("kept a price nobody offers: %+v", bank)
	}
}

func TestWorldRatesPerDollar(t *testing.T) {
	s, market, _, _ := newTestService(t)
	got, at := board(t, s, World).PerDollar()
	if at != 1798156951000 {
		t.Errorf("updated at %d", at)
	}
	if got["AFN"] != "66.966216" || got["IRR"] != "2070000.5" || got["USD"] != "" || len(got) != 7 {
		t.Fatalf("world: %v", got)
	}
	if market.asked.Load() != 0 {
		t.Error("asked a market nobody follows")
	}
	if _, err := s.Board(t.Context(), "somewhere"); err == nil {
		t.Error("an unknown source had an answer")
	}
}

func TestOneAnswerServesEveryone(t *testing.T) {
	s, market, world, pool := newTestService(t)
	slow := func(w http.ResponseWriter, r *http.Request) { time.Sleep(50 * time.Millisecond); boards(w, r) }
	market.answer.Store(&slow)
	done := make(chan error)
	for range 5 {
		go func() { _, err := s.Board(context.Background(), "sarai-shahzada"); done <- err }()
	}
	for range 5 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	later(t, pool, 14)
	board(t, s, "sarai-shahzada")
	if market.asked.Load() != 1 || world.asked.Load() != 1 {
		t.Fatalf("asked %d and %d times", market.asked.Load(), world.asked.Load())
	}
	later(t, pool, 2)
	board(t, s, "sarai-shahzada")
	if market.asked.Load() != 2 || world.asked.Load() != 1 {
		t.Fatalf("later asked %d and %d times", market.asked.Load(), world.asked.Load())
	}
}

func TestOldPricesStayWhenASourceFails(t *testing.T) {
	s, market, _, pool := newTestService(t)
	first := board(t, s, "sarai-shahzada")
	for _, problem := range []string{"", "<html>", `{"default_market_rates":{"market_slug":"khorasan-market","rates":[]}}`} {
		market.say(http.StatusOK, problem)
		later(t, pool, 20)
		got := board(t, s, "sarai-shahzada")
		if !got.Failed || got.Prices["USD/AFN"] != first.Prices["USD/AFN"] || got.CheckedAt >= first.CheckedAt {
			t.Fatalf("after %q: %+v", problem, got)
		}
	}
	asked := market.asked.Load()
	later(t, pool, 1)
	board(t, s, "sarai-shahzada")
	if market.asked.Load() != asked {
		t.Error("asked again right after a failure")
	}
	market.say(http.StatusOK, strings.ReplaceAll(kabulBoard, `"67.60"`, `"67.80"`))
	later(t, pool, 2)
	got := board(t, s, "sarai-shahzada")
	if p := got.Prices["USD/AFN"]; got.Failed || p.Sell != "67.8" || p.Was != "67.6" {
		t.Fatalf("back again: %+v", got)
	}
	// An unchanged price keeps what it was before.
	later(t, pool, 20)
	if p := board(t, s, "sarai-shahzada").Prices["USD/AFN"]; p.Was != "67.6" {
		t.Fatalf("lost the last change: %+v", p)
	}
}

func TestPricesWithoutTheWorld(t *testing.T) {
	s, market, world, pool := newTestService(t)
	world.say(http.StatusBadGateway, "")
	// With nothing to compare to, a price that can be right is accepted.
	if got := board(t, s, "sarai-shahzada"); len(got.Prices) != 5 {
		t.Fatalf("first prices: %+v", got.Prices)
	}
	// From then on the last one is the measure.
	market.say(http.StatusOK, strings.ReplaceAll(strings.ReplaceAll(kabulBoard, `"67.55"`, `"6755"`), `"67.60"`, `"6760"`))
	later(t, pool, 20)
	if got := board(t, s, "sarai-shahzada").Prices["USD/AFN"]; got.Sell != "67.6" {
		t.Fatalf("a slipped decimal point: %+v", got)
	}
	// A price nobody renewed for weeks says nothing about today.
	if _, err := pool.Exec(t.Context(), `UPDATE market_rates SET quoted_at=now()-interval '46 days' WHERE pair='AED/AFN'`); err != nil {
		t.Fatal(err)
	}
	if got := board(t, s, "sarai-shahzada").Prices; got["AED/AFN"].Sell != "" || got["USD/AFN"].Sell == "" {
		t.Fatalf("old prices: %+v", got)
	}
}
