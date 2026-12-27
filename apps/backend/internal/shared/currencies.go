package shared

import (
	"errors"
	"html/template"
	"math"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/matee/kaata-backend/internal/locale"
	"github.com/matee/kaata-backend/internal/metal"
)

type shareEntry struct {
	ID           string          `json:"id,omitempty"`
	Type         string          `json:"type"`
	Amount       float64         `json:"amount"`
	Description  string          `json:"description,omitempty"`
	Note         *string         `json:"note"`
	Date         int64           `json:"date"`
	RecordedAtMS *int64          `json:"recorded_at_ms,omitempty"`
	Currency     string          `json:"currency"`
	Attachments  []publishedFile `json:"attachments,omitempty"`
}

type shareHistorySettlement struct {
	AfterEntryID *string `json:"after_entry_id"`
	Date         int64   `json:"date"`
}

type shareHistory struct {
	Kind        string                   `json:"kind"`
	Entries     []shareEntry             `json:"entries"`
	Settlements []shareHistorySettlement `json:"settlements"`
}

type shareCurrencyLedger struct {
	Currency          string         `json:"currency"`
	CurrencyCode      string         `json:"currency_code"`
	Balance           *float64       `json:"balance"`
	Entries           []shareEntry   `json:"entries"`
	SettledChapters   int            `json:"settled_chapters"`
	SettledBoundaryMs *int64         `json:"settled_boundary_ms"`
	SettledBoundaries []int64        `json:"settled_boundaries"`
	History           []shareHistory `json:"history,omitempty"`
}

func validCurrency(code string) bool {
	if len(code) != 3 {
		return false
	}
	for _, r := range code {
		if r < 'A' || r > 'Z' {
			return false
		}
	}
	return true
}

const maxBillMoneyMinor = 1<<53 - 1

func validMoney(value float64) bool {
	minor := value * 100
	return !math.IsNaN(minor) && !math.IsInf(minor, 0) && math.Abs(minor) <= maxBillMoneyMinor && math.Abs(minor-math.Round(minor)) < 0.000001
}

func validateSharePayload(p sharePayload) error {
	if strings.TrimSpace(p.Person) == "" {
		return errors.New("person is required")
	}
	if p.V != 2 && p.V != 3 {
		if p.V > 2 || len(p.Currencies) != 0 {
			return errors.New("unsupported bill version")
		}
		if len(p.Entries) > 500 {
			return errors.New("too many entries")
		}
		return nil
	}
	if len(p.Currencies) == 0 || len(p.Currencies) > maxSharedCurrencies || len(p.Entries) != 0 {
		return errors.New("invalid currency statements")
	}
	seen := make(map[string]bool)
	entryIDs := make(map[string]bool)
	count := 0
	markers := 0
	validateEntry := func(entry shareEntry, code string) error {
		if entry.Currency != code || (entry.Type != "debt" && entry.Type != "payment") || entry.Amount < 0 || !validMoney(entry.Amount) || entry.Date < 0 || entry.Date > 8640000000000000 {
			return errors.New("invalid currency entry")
		}
		if entry.RecordedAtMS != nil && (*entry.RecordedAtMS < 0 || *entry.RecordedAtMS > 8640000000000000) {
			return errors.New("invalid entry recording date")
		}
		if utf8.RuneCountInString(entry.Description) > 340 || strings.IndexFunc(entry.Description, func(r rune) bool {
			return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) || r == '\u2028' || r == '\u2029'
		}) >= 0 {
			return errors.New("invalid entry description")
		}
		if p.V == 3 {
			if strings.TrimSpace(entry.ID) == "" || entryIDs[entry.ID] {
				return errors.New("duplicate or missing bill entry id")
			}
			entryIDs[entry.ID] = true
		}
		count++
		if count > maxSharedEntries {
			return errors.New("too many entries")
		}
		return nil
	}
	for _, statement := range p.Currencies {
		if !validCurrency(statement.CurrencyCode) || seen[statement.CurrencyCode] || strings.TrimSpace(statement.Currency) == "" || statement.Balance == nil || !validMoney(*statement.Balance) || statement.Entries == nil {
			return errors.New("invalid currency statement")
		}
		seen[statement.CurrencyCode] = true
		if statement.SettledChapters < 0 || statement.SettledChapters > maxSharedEntries || len(statement.SettledBoundaries) > maxSharedEntries {
			return errors.New("invalid settlement history")
		}
		if statement.SettledBoundaryMs != nil && (*statement.SettledBoundaryMs < 0 || *statement.SettledBoundaryMs > 8640000000000000) {
			return errors.New("invalid settlement boundary")
		}
		for _, boundary := range statement.SettledBoundaries {
			if boundary < 0 || boundary > 8640000000000000 {
				return errors.New("invalid settlement boundary")
			}
		}
		if p.V == 3 {
			markers += len(statement.SettledBoundaries)
			if len(statement.SettledBoundaries) == 0 && statement.SettledBoundaryMs != nil {
				markers++
			}
			if markers > maxSharedEntries {
				return errors.New("too many settlement markers")
			}
		}
		for _, entry := range statement.Entries {
			if err := validateEntry(entry, statement.CurrencyCode); err != nil {
				return err
			}
		}
		if (p.V != 3 && statement.History != nil) || len(statement.History) > maxSharedEntries {
			return errors.New("unsupported bill history")
		}
		for _, history := range statement.History {
			if (history.Kind != "pre_link" && history.Kind != "closed_shared") || len(history.Entries) == 0 {
				return errors.New("invalid bill history")
			}
			positions := make(map[string]int)
			runningMinor := 0.0
			for i, entry := range history.Entries {
				if err := validateEntry(entry, statement.CurrencyCode); err != nil {
					return err
				}
				positions[entry.ID] = i
				minor := math.Round(entry.Amount * 100)
				if entry.Type == "payment" {
					minor = -minor
				}
				runningMinor += minor
				if math.Abs(runningMinor) > maxBillMoneyMinor {
					return errors.New("unsafe historical balance")
				}
			}
			previous := -1
			for _, marker := range history.Settlements {
				markers++
				if markers > maxSharedEntries || marker.Date < 0 || marker.Date > 8640000000000000 {
					return errors.New("invalid history settlement")
				}
				position := -1
				if marker.AfterEntryID != nil {
					var exists bool
					position, exists = positions[*marker.AfterEntryID]
					if !exists {
						return errors.New("invalid history settlement anchor")
					}
				}
				if position < previous {
					return errors.New("unordered history settlements")
				}
				previous = position
			}
		}
	}
	return nil
}

func billCurrencyLabel(code, label, lang string) string {
	if code != "" {
		return metal.Unit(code, lang)
	}
	// Older single-currency bills can have only a frozen symbol, without an
	// ISO code. Keep that label rather than guessing which dollar it means.
	return label
}

// currencySymbols are the short signs people know their money by, for the round
// badge in the strip. A currency without one shows its code there. The list is
// apps/mobile/lib/currency-catalog.ts, and a test compares the two.
var currencySymbols = map[string]string{
	"AED": "د.إ", "AFN": "؋", "AUD": "A$", "BRL": "R$", "CAD": "CA$", "CNY": "CN¥",
	"EUR": "€", "GBP": "£", "HKD": "HK$", "ILS": "₪", "INR": "₹", "IRR": "﷼",
	"IRT": "تومان", "JPY": "¥", "KRW": "₩", "MXN": "MX$", "NZD": "NZ$", "PHP": "₱",
	"PKR": "₨", "TRY": "₺", "TWD": "NT$", "USD": "$", "VND": "₫", "XAF": "FCFA",
	"XCD": "EC$", "XCG": "Cg.", "XOF": "F\u202fCFA", "XPF": "CFPF",
	// The badge of a metal is its stamp. These are the letters in it.
	"AUM": "Au", "XAU": "Au", "AGM": "Ag", "XAG": "Ag",
}

type currencyPreview struct {
	Currency, Symbol, AbsBalance, Direction, Verb string
	Metal                                         template.HTML // the stamp of gold or silver
	Totals                                        *statementTotals
}

// LongSymbol says that the badge has to write its sign smaller.
func (c currencyPreview) LongSymbol() bool { return utf8.RuneCountInString(c.Symbol) > 2 }

// Wide sizes the balance: see amountWide.
func (c currencyPreview) Wide() float64 { return amountWide(c.AbsBalance) }

// together is what the bill calls all of its currencies in one view.
type together struct{ Name, Count, Before, After string }

// Together names the last tile of the strip and heads its statement, where the
// person's name stands between Before and After. Nil for a single currency.
func (v viewData) Together() *together {
	if len(v.Currencies) < 2 {
		return nil
	}
	n := strconv.Itoa(len(v.Currencies))
	switch v.Language() {
	case "ps":
		return &together{"ټول", localizeNum(n) + " اسعار", "د ", " حساب"}
	case "fa":
		return &together{"همه", localizeNum(n) + " واحد پول", "حساب ", ""}
	}
	return &together{"All", n + " currencies", "Account of ", ""}
}

// statementVerb is what a statement says about the person, from the
// customer's side: a positive balance means they owe the shop.
func statementVerb(direction, lang string) string {
	if direction != "owe" && direction != "credit" {
		direction = "settled"
	}
	if lang == "ps" {
		return map[string]string{"owe": "پوروړی دی", "credit": "طلبکار دی", "settled": "حساب یې تصفیه شوی"}[direction]
	}
	if locale.RTL(lang) {
		return map[string]string{"owe": "قرضدار است", "credit": "طلبکار است", "settled": "تصفیه شده"}[direction]
	}
	return map[string]string{"owe": "owes", "credit": "is owed", "settled": "is settled"}[direction]
}

func currencyPreviews(p sharePayload, lang string) []currencyPreview {
	result := make([]currencyPreview, 0, len(p.Currencies))
	for _, statement := range p.Currencies {
		direction := "settled"
		balance := 0.0
		if statement.Balance != nil {
			balance = *statement.Balance
		}
		if balance > 0 {
			direction = "owe"
		} else if balance < 0 {
			direction = "credit"
		}
		amount := absFmt(balance)
		if locale.RTL(lang) {
			amount = localizeNum(amount)
		}
		currency := billCurrencyLabel(statement.CurrencyCode, statement.Currency, lang)
		symbol := currencySymbols[statement.CurrencyCode]
		if symbol == "" {
			symbol = statement.CurrencyCode
		}
		result = append(result, currencyPreview{
			Currency:   currency,
			Symbol:     symbol,
			Metal:      metal.Mark(statement.CurrencyCode, 32),
			AbsBalance: amount,
			Direction:  direction,
			Verb:       statementVerb(direction, lang),
			Totals:     summarizeStatement(statement.Entries, statement.SettledBoundaryMs, balance, len(statement.History) > 0, currency, lang),
		})
	}
	return result
}
