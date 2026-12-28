package redenomination

import (
	"encoding/json"
	"maps"
	"os"
	"testing"
)

func TestVectors(t *testing.T) {
	b, err := os.ReadFile("../../../_shared/rial-toman-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		From   string
		Rows   []Atom
		Minor  []int64
		Blocks []string
		Totals map[string]string
	}
	if err = json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	for i, c := range cases {
		p := Convert(c.From, c.Rows)
		if len(p.Blocks) != len(c.Blocks) {
			t.Fatal(i, p.Blocks)
		}
		for j, reason := range c.Blocks {
			if p.Blocks[j].Reason != reason {
				t.Fatal(i, p.Blocks)
			}
		}
		for j, v := range c.Minor {
			if p.After[j].Minor != v {
				t.Fatal(i, p.After)
			}
		}
		for k, v := range c.Totals {
			if p.BeforeTotals[k] != v {
				t.Fatal(i, k, p)
			}
		}
		if len(p.Blocks) == 0 && !maps.Equal(p.BeforeTotals, p.AfterTotals) {
			t.Fatal(i, p)
		}
	}
}
