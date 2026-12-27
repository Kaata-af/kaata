// Package metal has the words and the sign of gold and silver, which people
// keep by weight. The unit in the ledger stays its code: XAU and XAG are troy
// ounces, AUM and AGM milligrams of pure metal, and nothing here converts them.
//
// The phone has the same words in apps/mobile/lib/currency-catalog.ts and the
// same drawing in apps/mobile/lib/metal-weight.ts. A test compares them.
package metal

import (
	"html/template"
	"strconv"

	"github.com/matee/kaata-backend/internal/locale"
)

type words struct{ en, fa, ps string }

// units stand after an amount. The milligram keeps its sign from the scale, and
// Pashto always names the metal in full, because زر alone also means a thousand.
// The mark U+200F keeps "mg" beside the amount in a line from right to left.
var units = map[string]words{
	"AUM": {"mg gold", "\u200fmg طلا", "\u200fmg سره زر"},
	"XAU": {"oz gold", "اونس طلا", "اونس سره زر"},
	"AGM": {"mg silver", "\u200fmg نقره", "\u200fmg سپین زر"},
	"XAG": {"oz silver", "اونس نقره", "اونس سپین زر"},
}

func (w words) in(lang string) string {
	switch locale.Normalize(lang) {
	case "fa":
		return w.fa
	case "ps":
		return w.ps
	}
	return w.en
}

// Unit is what stands after an amount: "mg gold", and for money its code.
func Unit(code, lang string) string {
	if unit, ok := units[code]; ok {
		return unit.in(lang)
	}
	return code
}

// Units has the unit of every metal in one language, for a page's own script.
func Units(lang string) map[string]string {
	all := make(map[string]string, len(units))
	for code, unit := range units {
		all[code] = unit.in(lang)
	}
	return all
}

type mark struct{ tile, word, fill, line, ink string }

// The stamps of a goldsmith: gold a filled tile with cut corners, silver a
// light oval, so gray paper and every eye can tell them apart.
var gold, silver = mark{
	tile: "M5 1H19L23 5V19L19 23H5L1 19V5Z",
	word: "M9.01 8.93L6.6 16.3L4.65 16.3L7.95 7.41L9.19 7.41L9.01 8.93ZM11.02 16.3L8.6 8.93L8.4 7.41L9.65 7.41L12.97 16.3L11.02 16.3ZM10.91 12.99L10.91 14.43L6.22 14.43L6.22 12.99L10.91 12.99ZM17.59 14.72L17.59 9.7L19.35 9.7L19.35 16.3L17.7 16.3L17.59 14.72ZM17.79 13.36L18.31 13.35Q18.31 14.23 18.04 14.93Q17.76 15.62 17.22 16.02Q16.67 16.42 15.84 16.42Q14.87 16.42 14.25 15.85Q13.64 15.27 13.64 13.96L13.64 9.7L15.4 9.7L15.4 13.97Q15.4 14.36 15.52 14.6Q15.64 14.84 15.86 14.94Q16.07 15.04 16.35 15.04Q16.9 15.04 17.21 14.82Q17.53 14.6 17.66 14.22Q17.79 13.83 17.79 13.36Z",
	fill: "#F0BE45", line: "#A87716", ink: "#4A3200",
}, mark{
	tile: "M10.5 2.5H13.5A9.5 9.5 0 0 1 13.5 21.5H10.5A9.5 9.5 0 0 1 10.5 2.5Z",
	word: "M8.96 8.23L6.54 15.6L4.59 15.6L7.9 6.71L9.13 6.71L8.96 8.23ZM10.97 15.6L8.54 8.23L8.35 6.71L9.6 6.71L12.92 15.6L10.97 15.6ZM10.86 12.29L10.86 13.73L6.16 13.73L6.16 12.29L10.86 12.29ZM17.81 9L19.41 9L19.41 15.38Q19.41 16.28 19.01 16.92Q18.61 17.55 17.89 17.87Q17.18 18.2 16.23 18.2Q15.82 18.2 15.36 18.09Q14.9 17.98 14.48 17.75Q14.06 17.52 13.78 17.16L14.55 16.12Q14.86 16.48 15.26 16.68Q15.67 16.88 16.15 16.88Q16.86 16.88 17.25 16.49Q17.64 16.11 17.64 15.39L17.64 10.52L17.81 9ZM13.37 12.38L13.37 12.25Q13.37 11.24 13.69 10.48Q14.02 9.72 14.62 9.3Q15.22 8.87 16.04 8.87Q16.7 8.87 17.15 9.12Q17.59 9.36 17.88 9.81Q18.17 10.26 18.33 10.87Q18.49 11.47 18.58 12.19L18.58 12.47Q18.47 13.39 18.17 14.13Q17.88 14.86 17.36 15.29Q16.84 15.72 16.03 15.72Q15.21 15.72 14.62 15.29Q14.02 14.85 13.69 14.09Q13.37 13.34 13.37 12.38ZM15.13 12.25L15.13 12.38Q15.13 12.92 15.27 13.37Q15.42 13.82 15.72 14.08Q16.01 14.34 16.48 14.34Q16.96 14.34 17.26 14.13Q17.57 13.93 17.72 13.57Q17.87 13.21 17.9 12.74L17.9 11.94Q17.89 11.55 17.8 11.25Q17.7 10.94 17.54 10.72Q17.37 10.5 17.11 10.38Q16.85 10.25 16.49 10.25Q16.03 10.25 15.73 10.52Q15.43 10.78 15.28 11.24Q15.13 11.69 15.13 12.25Z",
	fill: "#F1F4F7", line: "#7D8793", ink: "#2F3742",
}

var marks = map[string]mark{"AUM": gold, "XAU": gold, "AGM": silver, "XAG": silver}

// Mark draws the stamp of a metal, and nothing for money. Below 16 pixels
// nobody can read its letters.
func Mark(code string, size int) template.HTML {
	m, ok := marks[code]
	if !ok {
		return ""
	}
	side := strconv.Itoa(size)
	return template.HTML(`<svg viewBox="0 0 24 24" width="` + side + `" height="` + side + `" aria-hidden="true">` +
		`<path d="` + m.tile + `" fill="` + m.fill + `" stroke="` + m.line + `" stroke-width="1.5" stroke-linejoin="round"/>` +
		`<path d="` + m.word + `" fill="` + m.ink + `"/></svg>`)
}
