package shared

import "testing"

func TestStatementTotalsFollowBalanceChapter(t *testing.T) {
	boundary, recorded := int64(100), int64(150)
	entries := []shareEntry{
		{Type: "debt", Amount: 20, Date: 100},
		{Type: "payment", Amount: 20, Date: 99},
		{Type: "debt", Amount: 0.1, Date: 170},
		{Type: "debt", Amount: 0.2, Date: 50, RecordedAtMS: &recorded},
		{Type: "debt", Amount: 0, Date: 160},
		{Type: "payment", Amount: 0.3, Date: 200},
	}
	current := summarizeStatement(entries, &boundary, 0, false, "AFN", "fa")
	if current == nil || current.Given.Amount != "۰٫۳۰" || current.Received.Amount != "۰٫۳۰" || current.Given.Count != "۳ بار دادم" || current.Received.Count != "۱ بار گرفتم" || current.Scope != "مجموع‌ها مربوط به همین دوره است." {
		t.Fatalf("expected the current recorded chapter with exact localized totals, got %+v", current)
	}
	unreconciled := summarizeStatement(entries, &boundary, 5, false, "AFN", "en")
	if unreconciled == nil || unreconciled.Given.Amount != "20.30" || unreconciled.Received.Amount != "20.30" || unreconciled.Given.Count != "4 given" || unreconciled.Received.Count != "2 received" || unreconciled.Scope != "Totals cover the tallies included in this bill." {
		t.Fatalf("incomplete bills should summarize all included rows, got %+v", unreconciled)
	}
}

func TestStatementGrossAmountsCanExceedSafeMinorUnits(t *testing.T) {
	const amount = 90_000_000_000_000
	entries := []shareEntry{
		{Type: "debt", Amount: amount}, {Type: "payment", Amount: amount},
		{Type: "debt", Amount: amount}, {Type: "payment", Amount: amount},
		{Type: "debt", Amount: 0.01}, {Type: "payment", Amount: 0.01},
	}
	totals := summarizeStatement(entries, nil, 0, false, "AFN", "en")
	if totals == nil || totals.Given.Amount != "180,000,000,000,000.01" || totals.Received.Amount != totals.Given.Amount || totals.Scope != "" {
		t.Fatalf("gross totals must retain the last minor unit, got %+v", totals)
	}
}
