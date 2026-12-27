package shared

import (
	"html/template"
	"strings"
	"time"

	"github.com/matee/kaata-backend/internal/locale"
)

// What the live account page (internal/livelink) takes from the bill, so that
// both write days, amounts and currencies the same way.

// BillStyles exposes only the embedded first-party stylesheet.
func BillStyles() template.CSS { return billCSS }

// BillTime uses the same local day as billDateForLanguage.
func BillTime(ms int64) time.Time { return time.UnixMilli(ms).In(kabulTZ) }

// BillDay is a day in Kabul as a bill in this language writes it, when the
// shopkeeper's own calendar isn't known.
func BillDay(ms int64, lang string) string {
	return billDateForLanguage(ms, lang, resolveCalendar("", locale.RTL(lang)), 0)
}

// BillDigits writes numbers in the digits of this language.
func BillDigits(text, lang string) string {
	if locale.RTL(lang) {
		return localizeNum(text)
	}
	return text
}

// BillAmount writes an exact decimal of the ledger without its sign, as a bill
// does: thousands apart, and no ".00". It never turns it into a float.
func BillAmount(value, lang string) string {
	whole, fraction, _ := strings.Cut(strings.TrimLeft(value, "+-"), ".")
	whole = groupThousands(whole)
	if strings.Trim(fraction, "0") != "" {
		whole += "." + fraction
	}
	return BillDigits(whole, lang)
}

// BillWide sizes an amount: see amountWide.
func BillWide(amount string) float64 { return amountWide(amount) }

// BillSymbol is the short sign in a currency's round badge, or its code.
func BillSymbol(code string) string {
	if symbol := currencySymbols[code]; symbol != "" {
		return symbol
	}
	return code
}

// BillMark is the letter in the round mark beside the shop's name.
func BillMark(shop string) string { return viewData{Shop: shop}.ShopMark() }
