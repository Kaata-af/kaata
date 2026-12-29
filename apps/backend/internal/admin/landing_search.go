package admin

import (
	"cmp"
	"math"
	"slices"
	"time"
)

// Finding the hour since when something is different, and the two equal sides
// that are compared around an hour.

type landingSpan struct{ from, to time.Time }

func (s landingSpan) contains(at time.Time) bool { return !at.Before(s.from) && at.Before(s.to) }
func (s landingSpan) days() float64              { return float64(s.to.Sub(s.from)) / float64(landingDay) }
func (s landingSpan) report() LandingSpan {
	return LandingSpan{From: s.from.UTC().Format(time.RFC3339), To: s.to.UTC().Format(time.RFC3339)}
}

// landingSpans are the time after a moment and as much time before it, moved
// back by whole days so that both cover the same hours of the day. When little
// was counted before the moment, the later side ends before now.
func landingSpans(at, since, end time.Time) (before, after landingSpan, ok bool) {
	length := min(end.Sub(at), landingSide)
	if length < time.Hour {
		return before, after, false
	}
	days := (length + landingDay - 1) / landingDay
	if room := at.Sub(since) / landingDay; days > room {
		days, length = room, min(length, room*landingDay)
	}
	if days < 1 {
		return before, after, false
	}
	after = landingSpan{at, at.Add(length)}
	return landingSpan{at.Add(-days * landingDay), after.to.Add(-days * landingDay)}, after, true
}

// landingSum is what a stretch of time brought, and how many visits its hours
// of the day usually bring.
type landingSum struct {
	LandingVisits
	usual float64
}

// landingSeries adds up any stretch of full hours at once. Each entry holds
// everything before its hour, for the ads and for everybody else.
type landingSeries struct {
	from time.Time
	sums [][2]landingSum
}

func newLandingSeries(from, end time.Time) *landingSeries {
	return &landingSeries{from, make([][2]landingSum, max(0, int(end.Sub(from)/time.Hour))+1)}
}

func (s *landingSeries) hour(i int) time.Time   { return s.from.Add(time.Duration(i) * time.Hour) }
func (s *landingSeries) index(at time.Time) int { return int(at.Sub(s.from) / time.Hour) }

func (s *landingSeries) add(hour time.Time, ads bool, v LandingVisits) {
	i := s.index(hour) + 1
	if i < 1 || i >= len(s.sums) {
		return
	}
	sum := &s.sums[i][landingGroup(ads)]
	sum.Visits += v.Visits
	sum.Store += v.Store
}

func (s *landingSeries) accumulate() {
	var visits [24][2]float64
	var days [24]float64
	for i := 1; i < len(s.sums); i++ {
		hour := s.hour(i - 1).In(kabul).Hour()
		days[hour]++
		for g := range s.sums[i] {
			visits[hour][g] += float64(s.sums[i][g].Visits)
		}
	}
	for i := 1; i < len(s.sums); i++ {
		hour := s.hour(i - 1).In(kabul).Hour()
		for g := range s.sums[i] {
			last := s.sums[i-1][g]
			s.sums[i][g].Visits += last.Visits
			s.sums[i][g].Store += last.Store
			s.sums[i][g].usual = last.usual + visits[hour][g]/days[hour]
		}
	}
}

func (s *landingSeries) between(from, to, group int) landingSum {
	a, b := s.sums[from][group], s.sums[to][group]
	return landingSum{LandingVisits{b.Visits - a.Visits, b.Store - a.Store}, b.usual - a.usual}
}

func (s *landingSeries) over(span landingSpan, group int) LandingVisits {
	return s.between(s.index(span.from), s.index(span.to), group).LandingVisits
}

func landingGroup(ads bool) int {
	if ads {
		return 0
	}
	return 1
}

// The least standard errors a change is apart. Trying hundreds of hours finds
// something in pure chance too, so finding one asks for more than the page asks
// of the two sides of a moment that somebody chose.
const (
	landingFinds = 4.0
	landingHolds = 3.0
)

type landingChange struct {
	LandingFound
	at time.Time
	// How many taps on a store button it won or cost in a day. Visits and shares
	// can be compared through it, and small groups weigh little.
	taps float64
}

// changes are the last clear change of the visits and of the share that taps,
// for both groups. The one that moved the most taps is the first.
func (s *landingSeries) changes(since, end time.Time) []landingChange {
	found := []landingChange{}
	for group := range 2 {
		for _, what := range []string{"taps", "visits"} {
			if change, ok := s.lastChange(group, what, since, end); ok {
				found = append(found, change)
			}
		}
	}
	slices.SortStableFunc(found, func(a, b landingChange) int { return cmp.Compare(b.taps, a.taps) })
	return found
}

// lastChange is the hour since when one number is as it is now. It splits the
// time where the two parts differ most, then looks again after that hour, until
// the rest holds no other change. Splitting everything finds the true hour. The
// two equal sides alone do not, because they grow by a whole day at some hours,
// and the longer sides win. They only confirm that the hour of the day is not
// the reason.
func (s *landingSeries) lastChange(group int, what string, since, end time.Time) (found landingChange, ok bool) {
	last := s.index(end)
	first := max(s.index(since.Add(landingDay)), last-int(landingSearch/time.Hour))
	start := max(s.index(since), last-int(landingSide/time.Hour))
	for {
		best, clearest := 0, landingFinds
		for i := max(first, start+1); i <= last-3; i++ {
			if score := s.split(start, i, last, group, what); score > clearest && s.confirms(s.hour(i), s.hour(start), end, group, what) {
				best, clearest = i, score
			}
		}
		if best == 0 {
			return found, ok
		}
		found, ok = s.describe(best, since, end, group, what), true
		if what == "taps" {
			// Every hour that splits the time nearly as well could be the true one.
			from, to := best, best
			for i := start + 1; i < last; i++ {
				if score := s.split(start, i, last, group, what); clearest*clearest-score*score < 8 {
					from, to = min(from, i), max(to, i)
				}
			}
			found.Between = landingSpan{s.hour(from), s.hour(to)}.report()
		}
		start = best
	}
}

// split is how many standard errors the time before and after an hour are apart.
func (s *landingSeries) split(start, at, end, group int, what string) float64 {
	b, a := s.between(start, at, group), s.between(at, end, group)
	if what == "taps" {
		return shareScoreOf(b.LandingVisits, a.LandingVisits)
	}
	if b.usual == 0 || a.usual == 0 {
		return 0
	}
	rate := float64(b.Visits+a.Visits) / (b.usual + a.usual)
	return math.Abs(float64(a.Visits)/a.usual-float64(b.Visits)/b.usual) / math.Sqrt(rate*(1/a.usual+1/b.usual))
}

func (s *landingSeries) confirms(at, since, end time.Time, group int, what string) bool {
	before, after, ok := landingSpans(at, since, end)
	if !ok {
		return false
	}
	b, a := s.over(before, group), s.over(after, group)
	if what == "taps" {
		return shareScoreOf(b, a) >= landingHolds
	}
	return arrivalScoreOf(b.Visits, a.Visits, after.days()) >= landingHolds
}

func (s *landingSeries) describe(i int, since, end time.Time, group int, what string) landingChange {
	at := s.hour(i)
	before, after, _ := landingSpans(at, since, end)
	b, a := s.over(before, group), s.over(after, group)
	share := func(v LandingVisits) float64 { return float64(v.Store) / max(1, float64(v.Visits)) }
	moved := (share(a) - share(b)) * float64(a.Visits)
	if what == "visits" {
		moved = float64(a.Visits-b.Visits) * share(LandingVisits{a.Visits + b.Visits, a.Store + b.Store})
	}
	hour := landingSpan{at, at}.report()
	return landingChange{
		LandingFound: LandingFound{At: hour.From, Between: hour, Ads: group == 0, What: what, Before: b, After: a},
		at:           at, taps: math.Abs(moved) / after.days(),
	}
}

// shareScoreOf is how many standard errors two shares are apart, or 0 when
// there are few visits or the difference would not matter.
func shareScoreOf(before, after LandingVisits) float64 {
	b, a := float64(before.Visits), float64(after.Visits)
	if b < 50 || a < 50 {
		return 0
	}
	pooled := float64(before.Store+after.Store) / (b + a)
	diff := math.Abs(float64(after.Store)/a - float64(before.Store)/b)
	if min(pooled, 1-pooled)*min(a, b) < 5 || diff < max(0.02, 0.1*pooled) {
		return 0
	}
	return diff / math.Sqrt(pooled*(1-pooled)*(1/a+1/b))
}

// arrivalScoreOf allows for days that differ by a fifth without any reason. So
// half the visits are a change after two days, and almost none after one.
func arrivalScoreOf(before, after int64, days float64) float64 {
	b, a := float64(before), float64(after)
	if days < 1 || a+b < 100 || min(a, b) > 0.7*max(a, b) {
		return 0
	}
	const daily = 0.2
	return math.Abs(math.Log((a+0.5)/(b+0.5))) / math.Sqrt(1/(a+0.5)+1/(b+0.5)+2*daily*daily/days)
}
