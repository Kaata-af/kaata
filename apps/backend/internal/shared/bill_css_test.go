package shared

import (
	"bytes"
	"os"
	"strings"
	"testing"
)

// The website draws the same bill with its own copy of bill.css: before a bill
// is sent from the web app, and when this server can't be reached. A change to
// only one of the two files makes two different bills.
func TestBillStylesheetIsTheWebsitesCopy(t *testing.T) {
	const copy = "../../../web/src/pages/CustomerView.css"
	web, err := os.ReadFile(copy)
	if os.IsNotExist(err) {
		t.Skip("the website is not part of this checkout")
	}
	if err != nil {
		t.Fatal(err)
	}
	if string(web) != billStylesheet {
		t.Fatalf("bill.css and %s differ: copy the changed file over the other one", copy)
	}
}

func TestBillStylesheetGoesIntoThePageWhole(t *testing.T) {
	css := string(billCSS)
	// A comment is weight every customer downloads, and "</" would end the
	// <style> element the sheet stands in.
	for _, unwanted := range []string{"/*", "*/", "</", "\n", "\r", "  "} {
		if strings.Contains(css, unwanted) {
			t.Fatalf("the page's stylesheet contains %q", unwanted)
		}
	}
	for _, rule := range []string{
		".bill .balance {",
		`.bill[dir="rtl"] .paper {`,
		"@media print {",
		"@keyframes bill-in {",
	} {
		if !strings.Contains(css, rule) {
			t.Fatalf("the page's stylesheet lost %q", rule)
		}
	}
	if got := compactCSS("a{b:c}/* one */ d {\n  e: f; /* two\n lines */\n}\n/* open"); got != "a{b:c} d { e: f; }" {
		t.Fatalf("compactCSS = %q", got)
	}

	var page bytes.Buffer
	if err := viewTmpl.Execute(&page, viewData{Lang: "fa", RTL: true, Direction: "owe", Person: "احمد", AbsBalance: "۱۲٬۴۵۰", Currency: "AFN", Token: "synthetic"}); err != nil {
		t.Fatal(err)
	}
	html := page.String()
	if !strings.Contains(html, css) {
		t.Fatal("the page should carry the stylesheet exactly as it was made")
	}
	if strings.Contains(html, "ZgotmplZ") {
		t.Fatal("the template refused a value it was given")
	}
}

// A long amount gets smaller and never breaks in the middle. The stylesheet
// takes its size from how many digits wide the amount is.
func TestAmountsSayHowWideTheyAre(t *testing.T) {
	for amount, wide := range map[string]float64{
		"":           1,
		"0":          1,
		"1,234.50":   7,
		"۱۲٬۴۵۰":     5.5,
		"۱٬۲۳۴٫۵۰":   7,
		"12,345,678": 9,
	} {
		if got := amountWide(amount); got != wide {
			t.Errorf("amountWide(%q) = %v, want %v", amount, got, wide)
		}
	}

	side := func(amount string) statementFlow { return statementFlow{Amount: amount} }
	pair := statementTotals{Given: side("12,345,678"), Received: side("500")}
	if pair.Wide() != 9 || pair.Stack() {
		t.Fatalf("nine digits still stand side by side: wide %v, stack %v", pair.Wide(), pair.Stack())
	}
	pair.Received = side("1,234,567,890")
	if pair.Wide() != 11.5 || !pair.Stack() {
		t.Fatalf("longer totals each take a line: wide %v, stack %v", pair.Wide(), pair.Stack())
	}

	var page bytes.Buffer
	data := viewData{Lang: "en", Direction: "owe", Person: "Ahmad", AbsBalance: "1,234.50", Currency: "AFN", Token: "synthetic", Totals: &pair}
	if err := viewTmpl.Execute(&page, data); err != nil {
		t.Fatal(err)
	}
	html := page.String()
	for _, want := range []string{
		`<div class="hero paper" style="--wide:7">`,
		`<dl class="flowtotals stack" style="--wide:11.5">`,
		`<div class="shopmark"`,
	} {
		if strings.Contains(html, want) != (want != `<div class="shopmark"`) {
			t.Fatalf("page and %q: a bill without a shop has no mark, and amounts carry their width", want)
		}
	}
	data.Shop = "  دکان احمد"
	if data.ShopMark() != "د" {
		t.Fatalf("ShopMark = %q", data.ShopMark())
	}
	data.Shop = "ahmad & sons"
	if data.ShopMark() != "A" {
		t.Fatalf("ShopMark = %q", data.ShopMark())
	}
}
