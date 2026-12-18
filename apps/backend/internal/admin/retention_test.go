package admin

import (
	"testing"
	"time"

	"github.com/matee/kaata-backend/internal/testutil"
)

func TestRetentionCountsEligibleInstallsOncePerExactDay(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	setActivityCutover(t, pool, "2026-09-01")
	svc := NewService(pool, nil, nil)
	now := activityTime(t, "2026-10-01T10:00:00Z")
	svc.now = func() time.Time { return now }

	old := seedActivityInstall(t, pool, nil, "2026-09-01T10:00:00Z")
	seedActivityInstall(t, pool, nil, "2026-09-01T11:00:00Z") // eligible even without activity
	week := seedActivityInstall(t, pool, nil, "2026-09-24T10:00:00Z")
	yesterday := seedActivityInstall(t, pool, nil, "2026-09-30T10:00:00Z")
	seedActivityInstall(t, pool, nil, "2026-10-01T08:00:00Z") // not yet eligible

	seedActivityHour(t, pool, old, "2026-09-02T09:00:00Z")
	seedActivityHour(t, pool, old, "2026-09-02T10:00:00Z")
	seedActivityHour(t, pool, old, "2026-09-09T10:00:00Z") // D8 does not count for D7
	for _, id := range []string{old, week, yesterday} {
		seedActivityHour(t, pool, id, "2026-09-30T19:30:00Z") // midnight in Kabul
	}

	st, err := svc.GetStats(t.Context(), "day", 1)
	if err != nil {
		t.Fatal(err)
	}
	got := [6]int64{st.RetD1Eligible, st.RetD1Retained, st.RetD7Eligible, st.RetD7Retained, st.RetD30Eligible, st.RetD30Retained}
	if want := [6]int64{4, 2, 3, 1, 2, 1}; got != want {
		t.Errorf("eligible and retained on D1, D7, D30 = %v, want %v", got, want)
	}
}

func TestGrowthAccountsForActivityBeforeFirstDisplayedWeek(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	setActivityCutover(t, pool, "2026-01-01")
	svc := NewService(pool, nil, nil)
	now := activityTime(t, "2026-10-03T10:00:00Z") // Saturday
	svc.now = func() time.Time { return now }
	start := now.AddDate(0, 0, -7*(growthWeeks-1))
	week := func(n int) string { return start.AddDate(0, 0, 7*n).Format(time.RFC3339) }

	for _, visits := range [][]int{{-1, 0}, {-2, 0}, {-1}, {0}} {
		id := seedActivityInstall(t, pool, nil, week(visits[0]))
		for _, n := range visits {
			seedActivityHour(t, pool, id, week(n))
		}
	}
	g, err := svc.GetGrowth(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(g.GrowthAccounting) != growthWeeks {
		t.Fatalf("got %d weeks, want %d", len(g.GrowthAccounting), growthWeeks)
	}
	first := g.GrowthAccounting[0]
	if first.New != 1 || first.Retained != 1 || first.Resurrected != 1 || first.Churned != 1 {
		t.Errorf("first displayed week = %+v, want one in each group", first)
	}
	if g.GrowthAccounting[1].Churned != 3 || g.GrowthAccounting[2].Churned != 0 {
		t.Error("each inactive device should churn only once across consecutive empty weeks")
	}
}
