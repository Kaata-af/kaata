// Package redenomination is the exact Rial/Toman rule. No database or FX dependency.
package redenomination

import (
	"math/big"
	"sort"
)

const Max = 999999999999

// Atom is one monetary field. Count linked amounts only at their authoritative
// source. Marks, prices, limits and other non-postings use an empty Side.
type Atom struct {
	ID    string `json:"id"`
	Unit  string `json:"unit"`
	Minor int64  `json:"minor"`
	Side  string `json:"side,omitempty"`  // give, receive, in, out, opening or counted
	Group string `json:"group,omitempty"` // relationship or ISO day
}
type Block struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
}
type Plan struct {
	After        []Atom            `json:"after"`
	Blocks       []Block           `json:"blocks"`
	BeforeTotals map[string]string `json:"before_totals"`
	AfterTotals  map[string]string `json:"after_totals"`
}

func Other(code string) string {
	switch code {
	case "IRR":
		return "IRT"
	case "IRT":
		return "IRR"
	}
	return ""
}

func Scale(from string, minor int64) (int64, string) {
	if Other(from) == "" {
		return minor, "currency"
	}
	if minor < 0 || minor > Max || (from == "IRT" && minor > Max/10) {
		return minor, "range"
	}
	if from == "IRT" {
		return minor * 10, ""
	}
	if minor%10 != 0 {
		return minor, "fraction"
	}
	return minor / 10, ""
}

// Totals are decimal strings of hundredths of Rial, even when both units exist.
// Separate each person's net by unit before collecting positive/negative sides.
func Totals(rows []Atom) map[string]string {
	sums := map[string]*big.Int{}
	add := func(k string, v *big.Int) {
		if sums[k] == nil {
			sums[k] = new(big.Int)
		}
		sums[k].Add(sums[k], v)
	}
	nets := map[[2]string]*big.Int{}
	days := map[string]bool{}
	for _, a := range rows {
		if Other(a.Unit) == "" || a.Side == "" {
			continue
		}
		v := big.NewInt(a.Minor)
		if a.Unit == "IRT" {
			v.Mul(v, big.NewInt(10))
		}
		add(a.Side+"/"+a.Group, v)
		if a.Side == "give" || a.Side == "receive" {
			k := [2]string{a.Group, a.Unit}
			if nets[k] == nil {
				nets[k] = new(big.Int)
			}
			if a.Side == "receive" {
				v.Neg(v)
			}
			nets[k].Add(nets[k], v)
			add("net/"+a.Group, v)
		} else if a.Side == "in" || a.Side == "out" || a.Side == "opening" || a.Side == "counted" {
			days[a.Group] = true
		}
	}
	for _, v := range nets {
		if v.Sign() < 0 {
			add("pay", new(big.Int).Neg(v))
		} else if v.Sign() > 0 {
			add("collect", v)
		}
	}
	var dates []string
	for k := range days {
		dates = append(dates, k)
	}
	sort.Strings(dates)
	carry := new(big.Int)
	for _, day := range dates {
		d := "/" + day
		if sums["opening"+d] == nil {
			add("opening"+d, carry)
		}
		v := new(big.Int).Set(sums["opening"+d])
		if x := sums["in"+d]; x != nil {
			v.Add(v, x)
		}
		if x := sums["out"+d]; x != nil {
			v.Sub(v, x)
		}
		add("expected"+d, v)
		carry = v
		if x := sums["counted"+d]; x != nil {
			add("difference"+d, new(big.Int).Sub(x, v))
			carry = x
		}
		add("carry"+d, carry)
	}
	out := map[string]string{}
	for k, v := range sums {
		out[k] = v.String()
	}
	return out
}

func Convert(from string, rows []Atom) Plan {
	p := Plan{After: append([]Atom{}, rows...), BeforeTotals: Totals(rows), Blocks: []Block{}}
	if Other(from) == "" {
		p.Blocks = append(p.Blocks, Block{"book", "currency"})
	}
	for i, a := range rows {
		if a.Unit != from {
			continue
		}
		v, reason := Scale(from, a.Minor)
		if reason != "" {
			p.Blocks = append(p.Blocks, Block{a.ID, reason})
			continue
		}
		p.After[i].Unit = Other(from)
		p.After[i].Minor = v
	}
	p.AfterTotals = Totals(p.After)
	if p.BeforeTotals["collect"] != p.AfterTotals["collect"] || p.BeforeTotals["pay"] != p.AfterTotals["pay"] {
		seen := map[string]bool{}
		for _, a := range rows {
			if a.Unit != from || (a.Side != "give" && a.Side != "receive") || seen[a.Group] {
				continue
			}
			seen[a.Group] = true
			var sides [2]big.Int
			for _, x := range rows {
				if x.Group != a.Group || Other(x.Unit) == "" || (x.Side != "give" && x.Side != "receive") {
					continue
				}
				i := 0
				if x.Unit == from {
					i = 1
				}
				v := x.Minor
				if x.Side == "receive" {
					v = -v
				}
				sides[i].Add(&sides[i], big.NewInt(v))
			}
			if sides[0].Sign()*sides[1].Sign() < 0 {
				p.Blocks = append(p.Blocks, Block{a.Group, "opposite"})
			}
		}
	}
	for k, v := range p.BeforeTotals {
		if k != "collect" && k != "pay" && p.AfterTotals[k] != v {
			p.Blocks = append(p.Blocks, Block{k, "proof"})
		}
	}
	return p
}
