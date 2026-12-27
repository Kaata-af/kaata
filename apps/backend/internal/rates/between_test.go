package rates

import (
	"encoding/json"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// The app and this server must find the same rate in the same prices. The web
// app's rate-vectors.test.ts checks the app's side of the same file.
func TestBetweenFindsTheAppsRate(t *testing.T) {
	raw, err := os.ReadFile("../../../_shared/rate-vectors.json")
	if os.IsNotExist(err) {
		t.Skip("the shared examples are not part of this checkout")
	}
	if err != nil {
		t.Fatal(err)
	}
	var vectors struct {
		Market map[string]Price
		World  struct {
			At        int64
			PerDollar map[string]string `json:"per_dollar"`
		}
		Cases []struct {
			Board string
			Pair  [2]string
			Rate  *Rate
		}
	}
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatal(err)
	}
	world := Board{Prices: map[string]Price{}}
	for code, price := range vectors.World.PerDollar {
		world.Prices["USD/"+code] = Price{Buy: price, Sell: price, At: vectors.World.At}
	}
	if len(vectors.Cases) < 100 {
		t.Fatalf("only %d examples", len(vectors.Cases))
	}
	for _, c := range vectors.Cases {
		m, w := Board{Prices: vectors.Market}, world
		if c.Board == "world" {
			m = Board{}
		}
		if c.Board == "market" {
			w = Board{}
		}
		got, ok := Between("sarai-shahzada", m, w, c.Pair[0], c.Pair[1])
		if ok != (c.Rate != nil) || (ok && got != *c.Rate) {
			t.Errorf("%s %v: got %+v, %v, want %+v", c.Board, c.Pair, got, ok, c.Rate)
		}
	}
	for _, pair := range [][2]string{{"USD", "USD"}, {"AUM", "AFN"}, {"USD", "AGM"}} {
		if _, ok := Between("sarai-shahzada", Board{Prices: vectors.Market}, world, pair[0], pair[1]); ok {
			t.Errorf("%v has no rate", pair)
		}
	}
}

func TestQuoteListsAreTheApps(t *testing.T) {
	source, err := os.ReadFile("../../../mobile/lib/exchange-quote.ts")
	if os.IsNotExist(err) {
		t.Skip("the phone app is not part of this checkout")
	}
	if err != nil {
		t.Fatal(err)
	}
	lists := regexp.MustCompile(`"([A-Z]{3}(?: [A-Z]{3}){10,})"`).FindAllStringSubmatch(string(source), -1)
	if len(lists) != 2 || !slices.Equal(strings.Fields(lists[0][1]), dearest) || !slices.Equal(strings.Fields(lists[1][1]), thousands) {
		t.Fatal("the lists in exchange-quote.ts and between.go differ")
	}
}
