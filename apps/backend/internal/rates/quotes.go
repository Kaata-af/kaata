package rates

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	codePattern  = regexp.MustCompile(`^[A-Z]{3}$`)
	pairPattern  = regexp.MustCompile(`^([A-Z]{3})([A-Z]{3})$`)
	pricePattern = regexp.MustCompile(`^[0-9]{1,9}(\.[0-9]{1,9})?$`)
	// The boards quote these for 1,000 units and nowhere say so.
	perThousand = map[string]bool{"INR/AFN": true, "PKR/AFN": true, "JPY/AFN": true, "IRT/AFN": true}
)

type quote struct {
	pair      string
	buy, sell *big.Rat
	at        time.Time
}

func (s *Service) get(ctx context.Context, url string, reply any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	res, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("status %d", res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(reply)
}

func (s *Service) askMarket(ctx context.Context, market string) ([]quote, error) {
	var reply struct {
		Board struct {
			Market string `json:"market_slug"`
			Rates  []struct {
				Pair string          `json:"currency"`
				Buy  json.RawMessage `json:"buy_rate"`
				Sell json.RawMessage `json:"sell_rate"`
				At   string          `json:"created_at"`
			} `json:"rates"`
		} `json:"default_market_rates"`
	}
	if err := s.get(ctx, s.marketURL+market, &reply); err != nil {
		return nil, err
	}
	if reply.Board.Market != market {
		return nil, fmt.Errorf("answered for %q", reply.Board.Market)
	}
	quotes, seen := []quote{}, map[string]bool{}
	for _, row := range reply.Board.Rates {
		// Iranian money is always quoted in toman, under the code of the rial.
		codes := pairPattern.FindStringSubmatch(strings.ReplaceAll(row.Pair, "IRR", "IRT"))
		if codes == nil || codes[1] == codes[2] {
			continue
		}
		q := quote{pair: codes[1] + "/" + codes[2], buy: price(row.Buy), sell: price(row.Sell)}
		if q.buy == nil || q.sell == nil || seen[q.pair] {
			continue
		}
		seen[q.pair] = true
		if perThousand[q.pair] {
			thousand := big.NewRat(1000, 1)
			q.buy.Quo(q.buy, thousand)
			q.sell.Quo(q.sell, thousand)
		}
		var err error
		if q.at, err = time.Parse(time.RFC3339, row.At); err != nil {
			q.at = time.Now()
		}
		quotes = append(quotes, q)
	}
	return quotes, nil
}

func (s *Service) askWorld(ctx context.Context) ([]quote, error) {
	var reply struct {
		Result string                 `json:"result"`
		Base   string                 `json:"base_code"`
		At     int64                  `json:"time_last_update_unix"`
		Rates  map[string]json.Number `json:"rates"`
	}
	if err := s.get(ctx, s.worldURL, &reply); err != nil {
		return nil, err
	}
	if reply.Result != "success" || reply.Base != "USD" || reply.At <= 0 {
		return nil, errors.New("unexpected answer")
	}
	quotes := []quote{}
	for code, number := range reply.Rates {
		rate, ok := new(big.Rat).SetString(number.String())
		if ok && rate.Sign() > 0 && code != "USD" && codePattern.MatchString(code) {
			quotes = append(quotes, quote{pair: "USD/" + code, buy: rate, sell: rate, at: time.Unix(reply.At, 0)})
		}
	}
	if len(quotes) == 0 {
		return nil, errors.New("no rates")
	}
	return quotes, nil
}

// A price arrives as text or as a number.
func price(raw json.RawMessage) *big.Rat {
	text := strings.Trim(string(raw), `"`)
	if !pricePattern.MatchString(text) {
		return nil
	}
	rate, ok := new(big.Rat).SetString(text)
	if !ok || rate.Sign() <= 0 {
		return nil
	}
	return rate
}

func decimal(rate *big.Rat) string {
	return strings.TrimSuffix(strings.TrimRight(rate.FloatString(15), "0"), ".")
}

// Prices are typed in by hand on these boards. One that is far from the
// world's rate must at least continue the last price we accepted, because
// Iranian money trades far from its official rate. A wide gap between buying
// and selling is no real offer.
func (q quote) plausible(world, last float64) bool {
	buy, _ := q.buy.Float64()
	sell, _ := q.sell.Float64()
	mid := (buy + sell) / 2
	near := func(reference, times float64) bool {
		return reference > 0 && mid > reference/times && mid < reference*times
	}
	return sell >= buy && sell <= buy*1.1 && (near(world, 2) || near(last, 1.5) || (world == 0 && last == 0))
}

func middle(p Price) float64 {
	buy, _ := strconv.ParseFloat(p.Buy, 64)
	sell, _ := strconv.ParseFloat(p.Sell, 64)
	return (buy + sell) / 2
}

// worldRate is zero when the world's board does not have both currencies.
func worldRate(world Board, pair string) float64 {
	perDollar := func(code string) float64 {
		switch code {
		case "USD":
			return 1
		case "IRT":
			return middle(world.Prices["USD/IRR"]) / 10
		}
		return middle(world.Prices["USD/"+code])
	}
	from, to, _ := strings.Cut(pair, "/")
	if unit := perDollar(from); unit > 0 {
		return perDollar(to) / unit
	}
	return 0
}
