package shared

import (
	"math"
	"math/big"
	"strings"

	"github.com/matee/kaata-backend/internal/locale"
)

type statementFlow struct {
	Label  string
	Amount string
	Count  string
}

type statementTotals struct {
	Currency string
	Given    statementFlow
	Received statementFlow
	Scope    string
	// Moved says that anything was given or received at all, and Share how much
	// of the two together was given, in percent with one decimal.
	Moved bool
	Share float64
}

// Wide sizes both totals by the longer one, so the pair reads at one size:
// see amountWide.
func (t statementTotals) Wide() float64 {
	return math.Max(amountWide(t.Given.Amount), amountWide(t.Received.Amount))
}

// Stack says the two totals are too long to stand side by side on a phone, so
// each takes a line of its own. Nine digits is what fits in half of the
// narrowest screen at a size that still reads.
func (t statementTotals) Stack() bool { return t.Wide() > 9 }

func summarizeStatement(entries []shareEntry, boundary *int64, balance float64, hasHistory bool, currency, lang string) *statementTotals {
	if len(entries) == 0 {
		// Old snapshots can carry a balance with no published transactions.
		return nil
	}
	for _, entry := range entries {
		if (entry.Type != "debt" && entry.Type != "payment") || entry.Amount < 0 || !validMoney(entry.Amount) {
			return nil
		}
	}

	rows := entries
	if boundary != nil && *boundary != 0 && validMoney(balance) {
		// Match the transaction list: hide settled rows only when the current
		// chapter's safe integer net explains the frozen balance.
		current := make([]shareEntry, 0, len(entries))
		var net int64
		coherent := true
		for _, entry := range entries {
			recorded := entry.Date
			if entry.RecordedAtMS != nil && *entry.RecordedAtMS >= 0 && *entry.RecordedAtMS <= 8640000000000000 {
				recorded = *entry.RecordedAtMS
			}
			if recorded <= *boundary {
				continue
			}
			current = append(current, entry)
			minor := int64(math.Round(entry.Amount * 100))
			if entry.Type == "payment" {
				minor = -minor
			}
			net += minor
			if net < -maxBillMoneyMinor || net > maxBillMoneyMinor {
				coherent = false
				break
			}
		}
		if coherent && net == int64(math.Round(balance*100)) {
			rows = current
		}
	}

	// Either direction's total can exceed the safe integer limit even when
	// the net and all individual minor-unit amounts fit within it.
	var given, received, minor big.Int
	givenCount, receivedCount := 0, 0
	for _, entry := range rows {
		minor.SetInt64(int64(math.Round(entry.Amount * 100)))
		if entry.Type == "payment" {
			received.Add(&received, &minor)
			receivedCount++
		} else {
			given.Add(&given, &minor)
			givenCount++
		}
	}
	var net big.Int
	net.Sub(&given, &received)
	reconciled := validMoney(balance) && net.IsInt64() && net.Int64() == int64(math.Round(balance*100))

	givenLabel, receivedLabel := "Total given", "Total received"
	givenCountFmt, receivedCountFmt := "{n} given", "{n} received"
	period, included := "Totals are for this period.", "Totals cover the tallies included in this bill."
	switch lang {
	case "fa":
		// Matee's wording (2026-12-27): what the shop gave is its "طلب".
		givenLabel, receivedLabel = "مجموع طلب", "مجموع گرفتم"
		givenCountFmt, receivedCountFmt = "{n} بار طلب", "{n} بار گرفتم"
		period, included = "مجموع‌ها مربوط به همین دوره است.", "مجموع‌ها بر اساس معاملات درج‌شده در این بل است."
	case "ps":
		givenLabel, receivedLabel = "ټول ورکړل شوي", "ټول ترلاسه شوي"
		givenCountFmt, receivedCountFmt = "{n} ځله ورکړل شوي", "{n} ځله ترلاسه شوي"
		period, included = "ټولیزې شمېرې د همدې دورې دي.", "ټولیزې شمېرې د همدې بل د راکړو ورکړو پر بنسټ دي."
	}
	scope := ""
	if !reconciled {
		scope = included
	} else if len(rows) < len(entries) || hasHistory {
		scope = period
	}
	count := func(format string, n int) string {
		amount := absFmt(float64(n))
		if locale.RTL(lang) {
			amount = localizeNum(amount)
		}
		return strings.Replace(format, "{n}", amount, 1)
	}
	var moved, share big.Int
	moved.Add(&given, &received)
	if moved.Sign() > 0 {
		share.Div(share.Mul(&given, big.NewInt(1000)), &moved)
	}
	return &statementTotals{
		Moved:    moved.Sign() > 0,
		Share:    float64(share.Int64()) / 10,
		Currency: currency,
		Given:    statementFlow{Label: givenLabel, Amount: formatStatementMinor(&given, lang), Count: count(givenCountFmt, givenCount)},
		Received: statementFlow{Label: receivedLabel, Amount: formatStatementMinor(&received, lang), Count: count(receivedCountFmt, receivedCount)},
		Scope:    scope,
	}
}

func formatStatementMinor(minor *big.Int, lang string) string {
	digits := minor.String()
	if len(digits) < 3 {
		digits = strings.Repeat("0", 3-len(digits)) + digits
	}
	whole, fraction := digits[:len(digits)-2], digits[len(digits)-2:]
	amount := groupThousands(whole)
	if fraction != "00" {
		amount += "." + fraction
	}
	if locale.RTL(lang) {
		return localizeNum(amount)
	}
	return amount
}
