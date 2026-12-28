package sync

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/matee/kaata-backend/internal/credit"
	rt "github.com/matee/kaata-backend/internal/redenomination"
	"sort"
)

const rialEvent = "rial_toman_switched"

type rialChange struct {
	From     string   `json:"from"`
	Token    string   `json:"token"`
	Undo     string   `json:"undo,omitempty"`
	Currency string   `json:"currency"`
	Default  string   `json:"default_entry_currency"`
	Enabled  []string `json:"enabled_currencies"`
}

// Project whole acceptance intervals in HLC order. A late or backdated write
// cannot move across the boundary by sorting before its server sequence.
func orderedLedger(events []LedgerEvent) []LedgerEvent {
	out := append([]LedgerEvent(nil), events...)
	start := 0
	order := func(end int) {
		chunk := out[start:end]
		sort.SliceStable(chunk, func(i, j int) bool { return CompareHLC(chunk[i].HLC, chunk[j].HLC) < 0 })
	}
	for i, e := range out {
		if e.EventType == rialEvent {
			order(i)
			start = i + 1
		}
	}
	order(len(out))
	return out
}

type rialState struct {
	Clock   HLC             `json:"clock"`
	ID      string          `json:"id"`
	Seq     int64           `json:"seq"`
	Change  rialChange      `json:"change"`
	Entries map[string]bool `json:"entries"`
	People  map[string]bool `json:"people"`
	Periods map[string]bool `json:"periods"`
}

func (p *Projection) hasRial() bool {
	if p.Rial != nil {
		return true
	}
	for _, e := range p.Entries {
		if e.Currency == "IRR" || e.OriginalCurrency == "IRR" {
			return true
		}
	}
	for _, r := range p.Relationships {
		if derefStr(r.DefaultEntryCurrency) == "IRR" {
			return true
		}
	}
	for _, unit := range p.PeriodUnits {
		if unit == "IRR" {
			return true
		}
	}
	return false
}

func applyRial(p *Projection, e *LedgerEvent) error {
	var c rialChange
	if json.Unmarshal(e.Payload, &c) != nil || rt.Other(c.From) == "" || len(c.Enabled) == 0 {
		return errors.New("invalid Rial switch")
	}
	prior := p.Rial
	if c.Undo != "" && (prior == nil || prior.ID != c.Undo) {
		return errors.New("missing Rial switch")
	}
	state := &rialState{Clock: e.HLC, ID: e.EventID, Seq: e.ServerSeq, Change: c, Entries: map[string]bool{}, People: map[string]bool{}, Periods: map[string]bool{}}
	for key, x := range p.Entries {
		if x.IsDeleted || x.DeletedAt != nil || x.Currency != c.From || c.Undo != "" && !prior.Entries[key] {
			continue
		}
		n, err := credit.Minor(x.AmountAFN.String())
		if err != nil {
			return err
		}
		v, reason := rt.Scale(c.From, n)
		if reason != "" {
			return fmt.Errorf("invalid Rial entry %s", key)
		}
		x.AmountAFN = json.Number(fmt.Sprintf("%d.%02d", v/100, v%100))
		x.Currency = rt.Other(c.From)
		state.Entries[key] = true
	}
	for key, x := range p.Relationships {
		if derefStr(x.DefaultEntryCurrency) == c.From && (c.Undo == "" || prior.People[key]) {
			to := rt.Other(c.From)
			x.DefaultEntryCurrency = &to
			state.People[key] = true
		}
	}
	for key, unit := range p.PeriodUnits {
		if unit == c.From && (c.Undo == "" || prior.Periods[key]) {
			p.PeriodUnits[key] = rt.Other(unit)
			state.Periods[key] = true
		}
	}
	enabled, _ := json.Marshal(c.Enabled)
	p.VaultSettings["enabled_currencies"] = string(enabled)
	p.VaultSettings["default_entry_currency"] = c.Default
	p.VaultSettings["currency"] = c.Currency
	p.Rial = state
	return nil
}
