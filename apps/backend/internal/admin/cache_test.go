package admin

import (
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func readCached(t *testing.T, h http.Handler, path string, header map[string]string) (*httptest.ResponseRecorder, string) {
	t.Helper()
	r := httptest.NewRequest(http.MethodGet, path, nil)
	for name, value := range header {
		r.Header.Set(name, value)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	body := io.Reader(w.Body)
	if w.Header().Get("Content-Encoding") == "gzip" {
		plain, err := gzip.NewReader(w.Body)
		if err != nil {
			t.Fatal(err)
		}
		body = plain
	}
	text, err := io.ReadAll(body)
	if err != nil {
		t.Fatal(err)
	}
	return w, string(text)
}

func TestCacheSharesOneReadUntilItIsOldOrForgotten(t *testing.T) {
	cache := NewCache()
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, kabul)
	cache.now = func() time.Time { return now }
	var reads atomic.Int64
	h := cache.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, strconv.FormatInt(reads.Add(1), 10)+r.URL.RawQuery)
	}))

	var wait sync.WaitGroup
	for range 20 {
		wait.Go(func() {
			if _, body := readCached(t, h, "/v1/admin/users", nil); body != "1" {
				t.Errorf("body %q", body)
			}
		})
	}
	wait.Wait()
	first, body := readCached(t, h, "/v1/admin/users", map[string]string{"Accept-Encoding": "gzip, br"})
	if body != "1" || first.Header().Get("Content-Encoding") != "gzip" || first.Header().Get("Cache-Control") != "no-store" ||
		first.Header().Get("Content-Type") != "application/json" || first.Header().Get("Access-Control-Expose-Headers") != "ETag" {
		t.Fatalf("body %q headers %v", body, first.Header())
	}
	same, body := readCached(t, h, "/v1/admin/users", map[string]string{"If-None-Match": first.Header().Get("ETag")})
	if same.Code != http.StatusNotModified || body != "" {
		t.Fatalf("unchanged report: %d %q", same.Code, body)
	}
	if _, body := readCached(t, h, "/v1/admin/links?days=7", nil); body != "2days=7" {
		t.Fatalf("another report: %q", body)
	}

	now = now.Add(31 * time.Second)
	changed, body := readCached(t, h, "/v1/admin/users", map[string]string{"If-None-Match": first.Header().Get("ETag")})
	if changed.Code != http.StatusOK || body != "3" {
		t.Fatalf("an old answer was served: %d %q", changed.Code, body)
	}
	cache.Forget()
	if _, body := readCached(t, h, "/v1/admin/users", nil); body != "4" {
		t.Fatalf("a forgotten answer was served: %q", body)
	}
	// Kabul's midnight ends every report of today.
	now = time.Date(2026, 12, 26, 23, 59, 55, 0, kabul)
	readCached(t, h, "/v1/admin/users", nil)
	now = now.Add(10 * time.Second)
	if _, body := readCached(t, h, "/v1/admin/users", nil); body != "6" {
		t.Fatalf("yesterday's answer was served: %q", body)
	}
	// Reads of one customer and writes go straight through.
	for range 2 {
		readCached(t, h, "/v1/admin/users/id/pro", nil)
	}
	if reads.Load() != 8 {
		t.Fatalf("%d reads", reads.Load())
	}
}

func TestCacheNeverServesWhatWasReadBeforeAChange(t *testing.T) {
	cache := NewCache()
	started, finish := make(chan struct{}, 2), make(chan struct{})
	value := "old"
	h := cache.Middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		read := value
		started <- struct{}{}
		<-finish
		_, _ = io.WriteString(w, read)
	}))
	early := make(chan string, 1)
	go func() { _, body := readCached(t, h, "/v1/admin/stats", nil); early <- body }()
	<-started
	value = "new"
	live := NewLive(context.Background(), true)
	live.Cache = cache
	live.NotifyOnSuccess(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})).
		ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/v1/admin/links", nil))
	late := make(chan string, 1)
	go func() { _, body := readCached(t, h, "/v1/admin/stats", nil); late <- body }()
	<-started
	close(finish)
	if a, b := <-early, <-late; a != "old" || b != "new" {
		t.Fatalf("early %q late %q", a, b)
	}
}

func TestCacheKeepsNoFailureAndSurvivesALeavingReader(t *testing.T) {
	cache := NewCache()
	calls := 0
	h := cache.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		switch calls {
		case 1:
			w.WriteHeader(http.StatusInternalServerError)
		case 2:
			panic("test panic")
		default:
			if r.Context().Err() != nil {
				t.Error("the read was cancelled with its reader")
			}
			_, _ = io.WriteString(w, "fine")
		}
	}))
	for range 2 {
		if w, _ := readCached(t, h, "/v1/admin/growth", nil); w.Code != http.StatusInternalServerError || w.Header().Get("ETag") != "" {
			t.Fatalf("failure: %d %v", w.Code, w.Header())
		}
	}
	gone, leave := context.WithCancel(t.Context())
	leave()
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(gone, http.MethodGet, "/v1/admin/growth", nil))
	if _, body := readCached(t, h, "/v1/admin/growth", nil); body != "fine" || calls != 3 {
		t.Fatalf("%q after %d reads", body, calls)
	}
}

func TestLiveMessageNamesWhatChanged(t *testing.T) {
	f := newAdminLiveFixture(t, true, 0)
	sub := &liveSubscription{changed: make(chan struct{}, 1), topics: map[string]struct{}{}}
	f.live.subs[sub] = struct{}{}
	f.live.Notify(liveLinks)
	f.live.Notify(liveMoney)
	f.live.Notify(liveLinks)
	if got := f.live.take(sub); len(got) != 2 || got[0] != liveLinks || got[1] != liveMoney {
		t.Fatalf("topics %v", got)
	}
	if got := f.live.take(sub); len(got) != 0 {
		t.Fatalf("topics sent twice: %v", got)
	}
}
