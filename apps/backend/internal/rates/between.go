package rates

import (
	"math"
	"math/big"
	"slices"
	"strconv"
	"strings"
)

// Rate is what Count of Unit come to in Other, halfway between what the market
// pays and what it asks. People quote the dearer money first: 1 USD is 64 AFN.
type Rate struct {
	Unit  string `json:"unit"`
	Count int    `json:"count"`
	Other string `json:"other"`
	// Rounded as people write it. Whoever converts uses exactly this number, so
	// that anyone can check the result by hand.
	Price string `json:"price"`
	// The market that quotes it, or World. Empty for rial and toman, which are
	// always ten to one.
	Source string `json:"source"`
	At     int64  `json:"at"`
}

// Between finds the rate of two currencies in a market's prices, and in the
// world's where the market has none. The app decides it the same way in
// rateBetween (apps/mobile/lib/exchange-rates.ts) and quotePair
// (exchange-quote.ts). apps/_shared/rate-vectors.json holds both to it.
func Between(source string, market, world Board, a, b string) (Rate, bool) {
	if a == b || isMetal(a) || isMetal(b) {
		return Rate{}, false
	}
	unit, count, other := quotePair(a, b)
	// Iranian prices are kept in toman. A rial is always a tenth of it.
	scale := 1.0
	from, to := unit, other
	if from == "IRR" {
		from, scale = "IRT", scale/10
	}
	if to == "IRR" {
		to, scale = "IRT", scale*10
	}
	rate := Rate{Unit: unit, Count: count, Other: other}
	if from == to {
		rate.Price = strconv.FormatFloat(scale*float64(count), 'f', -1, 64)
		return rate, true
	}
	found := find(market, world, from, to)
	if found == nil {
		return Rate{}, false
	}
	rate.Price = rounded((found.buy+found.sell)/2*scale*float64(count), found.exact)
	rate.Source, rate.At = source, found.at
	if found.world {
		rate.Source = World
	}
	return rate, rate.Price != "0"
}

func isMetal(code string) bool { return code == "AUM" || code == "AGM" }

type sides struct {
	buy, sell float64
	at        int64
	// It comes from the world's rates, at least in part.
	world bool
	// Written like this on the board, and not worked out from others.
	exact bool
}

func (s sides) spread() float64 { return s.sell / s.buy }

func cross(a, b *sides) *sides {
	if a == nil || b == nil {
		return nil
	}
	return &sides{buy: a.buy * b.buy, sell: a.sell * b.sell, at: min(a.at, b.at), world: a.world || b.world}
}

func quoted(board Board, a, b string) *sides {
	read := func(pair string) (buy, sell float64, at int64, ok bool) {
		price, ok := board.Prices[pair]
		buy, _ = strconv.ParseFloat(price.Buy, 64)
		sell, _ = strconv.ParseFloat(price.Sell, 64)
		return buy, sell, price.At, ok && buy > 0 && sell >= buy
	}
	if buy, sell, at, ok := read(a + "/" + b); ok {
		return &sides{buy: buy, sell: sell, at: at, exact: true}
	}
	if buy, sell, at, ok := read(b + "/" + a); ok {
		return &sides{buy: 1 / sell, sell: 1 / buy, at: at}
	}
	return nil
}

func find(market, world Board, a, b string) *sides {
	board := func(x, y string) *sides { return quoted(market, x, y) }
	everywhere := func(x, y string) *sides {
		rate := worldRate(world, x+"/"+y)
		if !(rate > 0) || math.IsInf(rate, 0) {
			return nil
		}
		_, at := world.PerDollar()
		return &sides{buy: rate, sell: rate, at: at, world: true}
	}
	either := func(x, y string) *sides {
		if rate := board(x, y); rate != nil {
			return rate
		}
		return everywhere(x, y)
	}
	listed := board(a, b)
	var through []*sides
	for _, pivot := range []string{"AFN", "USD"} {
		if pivot == a || pivot == b {
			continue
		}
		if rate := cross(board(a, pivot), board(pivot, b)); rate != nil {
			through = append(through, rate)
		}
	}
	slices.SortStableFunc(through, func(x, y *sides) int {
		switch {
		case x.spread() < y.spread():
			return -1
		case x.spread() > y.spread():
			return 1
		}
		return 0
	})
	if listed != nil {
		// The board writes the toman with two digits, so it is off by up to 4%.
		// The dollar's price in toman says it far better, as long as both agree.
		for _, rate := range through {
			middle := (rate.buy + rate.sell) / 2
			if rate.spread() < listed.spread() && middle >= listed.buy && middle <= listed.sell {
				return rate
			}
		}
		return listed
	}
	if len(through) > 0 {
		return through[0]
	}
	// What the market doesn't quote still goes through its own dollar.
	if a == "USD" || b == "USD" {
		return everywhere(a, b)
	}
	return cross(either(a, "USD"), either("USD", b))
}

// A price worked out from others gets as many digits as a board would write.
func rounded(price float64, exact bool) string {
	if !(price > 0) || math.IsInf(price, 0) {
		return "0"
	}
	places := 0
	switch {
	case price >= 1000:
	case price >= 10:
		places = 2
	default:
		places = max(4, 2-int(math.Floor(math.Log10(price))))
	}
	// An exact half goes up, as it does in the app.
	text := new(big.Rat).SetFloat64(price).FloatString(places)
	if exact {
		text = strconv.FormatFloat(price, 'g', 12, 64)
	}
	number, _ := strconv.ParseFloat(text, 64)
	return strconv.FormatFloat(number, 'f', -1, 64)
}

// People quote a rate by the dearer money: 1 USD is 278 PKR, never 1 PKR is
// 0.0036 USD. Dearest first. Both lists are the app's (exchange-quote.ts).
var dearest = strings.Fields("KWD BHD OMR JOD GBP CHF EUR USD SGD CAD AUD NZD AZN GEL ILS TMT PLN QAR AED SAR MYR BRL DKK CNY HKD SEK TJS NOK ZAR THB TRY UAH EGP PHP AFN RUB KGS INR BDT JPY NPR PKR LKR KZT IQD KRW UZS IDR VND LBP IRT IRR")

// Afghan boards count money cheaper than the afghani by the thousand.
var thousands = strings.Fields("BTN INR CVE RSD XPF SYP VUV BDT ISK KES HTG DZD NPR JMD LRD ETB JPY DJF GYD YER PKR LKR HUF AMD CRC KZT KMF SDG SOS XAF XOF AOA VES CLP KRW NGN RWF IQD ARS MWK MMK CDF TZS BIF COP MNT KHR UGX MGA SSP PYG GNF UZS IDR LAK VND LBP IRT")

func quotePair(a, b string) (unit string, count int, other string) {
	place := func(code string) int {
		if at := slices.Index(dearest, code); at >= 0 {
			return at
		}
		return len(dearest)
	}
	// Two that are not in the list still need one order for everybody.
	later := place(a) - place(b)
	if later == 0 {
		later = strings.Compare(a, b)
	}
	unit, other = a, b
	if a == "AFN" || (b != "AFN" && later > 0) {
		unit, other = b, a
	}
	switch {
	case other != "AFN":
		return unit, 1, other
	case unit == "IRR":
		return unit, 10_000, other
	case slices.Contains(thousands, unit):
		return unit, 1000, other
	}
	return unit, 1, other
}
