package admin

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/matee/kaata-backend/internal/httpx"
)

// cachedReads says how long an answer may serve every open dashboard. These
// reports read whole tables, and one check-in somewhere makes each of them old
// again, so an age limit is what keeps the database free for the shopkeepers.
// Anything the operator does empties the cache at once (Live.NotifyOnSuccess).
var cachedReads = map[string]time.Duration{
	"/v1/admin/stats":             15 * time.Second,
	"/v1/admin/today":             15 * time.Second,
	"/v1/admin/links":             10 * time.Second,
	"/v1/admin/product-usage":     30 * time.Second,
	"/v1/admin/users":             30 * time.Second,
	"/v1/admin/directory":         30 * time.Second,
	"/v1/admin/outreach":          30 * time.Second,
	"/v1/admin/day-comparison":    30 * time.Second,
	"/v1/admin/web-usage":         30 * time.Second,
	"/v1/admin/pro/revenue":       30 * time.Second,
	"/v1/admin/pro/billing-index": 30 * time.Second,
	"/v1/admin/growth":            time.Minute,
	"/v1/admin/feature-usage":     time.Minute,
	"/v1/admin/landing":           time.Minute,
	"/v1/admin/big-networks":      time.Minute,
	"/v1/admin/gold-use":          5 * time.Minute,
}

const (
	cacheReadTimeout = time.Minute
	maxCachedReads   = 64
)

// Cache keeps the last answer of the admin's slow reads in this process's
// memory. Two dashboards that ask at the same time share one query. It holds
// customer data, so it never touches a disk, and answers stay "no-store".
type Cache struct {
	mu      sync.Mutex
	entries map[string]*cachedRead
	now     func() time.Time
}

// cachedRead is written once, before ready closes.
type cachedRead struct {
	ready  chan struct{}
	until  time.Time
	status int
	kind   string
	etag   string
	packed []byte // gzip
}

func NewCache() *Cache {
	return &Cache{entries: make(map[string]*cachedRead), now: time.Now}
}

// Forget drops every answer. A read that is still running keeps its waiters but
// is not found again, so nothing read before a change is served after it.
func (c *Cache) Forget() {
	c.mu.Lock()
	c.entries = make(map[string]*cachedRead)
	c.mu.Unlock()
}

// Middleware goes behind AdminKeyMiddleware: whoever gets here holds the key.
func (c *Cache) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		keep, ok := cachedReads[r.URL.Path]
		if !ok || r.Method != http.MethodGet {
			next.ServeHTTP(w, r)
			return
		}
		now := c.now()
		// A report of "today" is another report after midnight in Kabul.
		key := now.In(kabul).Format("2006-01-02 ") + r.URL.Path + "?" + r.URL.RawQuery
		c.mu.Lock()
		entry := c.entries[key]
		if entry == nil || entry.old(now) {
			for other, e := range c.entries {
				if e.old(now) {
					delete(c.entries, other)
				}
			}
			entry = &cachedRead{ready: make(chan struct{})}
			if len(c.entries) < maxCachedReads {
				c.entries[key] = entry
			}
			go c.read(entry, key, keep, next, r)
		}
		c.mu.Unlock()
		select {
		case <-entry.ready:
			entry.write(w, r)
		case <-r.Context().Done():
		}
	})
}

// old is false while the entry is still being read.
func (e *cachedRead) old(now time.Time) bool {
	select {
	case <-e.ready:
		return !now.Before(e.until)
	default:
		return false
	}
}

// read outlives the request that asked for it. Someone who opens a page and
// leaves again finds it ready the next time.
func (c *Cache) read(entry *cachedRead, key string, keep time.Duration, next http.Handler, r *http.Request) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), cacheReadTimeout)
	answer := &heldAnswer{header: http.Header{}}
	defer func() {
		cancel()
		if failure := recover(); failure != nil {
			log.Printf("admin read %s: panic: %v", r.URL.Path, failure)
			answer = &heldAnswer{header: http.Header{}}
			httpx.Error(answer, http.StatusInternalServerError, "report failed")
		}
		if answer.status == 0 {
			answer.status = http.StatusOK
		}
		entry.status, entry.kind = answer.status, answer.header.Get("Content-Type")
		sum := sha256.Sum256(answer.body.Bytes())
		entry.etag = `W/"` + base64.RawURLEncoding.EncodeToString(sum[:12]) + `"`
		var packed bytes.Buffer
		zip := gzip.NewWriter(&packed)
		_, _ = zip.Write(answer.body.Bytes())
		_ = zip.Close()
		entry.packed = packed.Bytes()
		if entry.status == http.StatusOK {
			entry.until = c.now().Add(keep)
		} else {
			// The next request tries again.
			c.mu.Lock()
			if c.entries[key] == entry {
				delete(c.entries, key)
			}
			c.mu.Unlock()
		}
		close(entry.ready)
	}()
	next.ServeHTTP(answer, r.WithContext(ctx))
}

func (e *cachedRead) write(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Vary", "Accept-Encoding")
	if e.status == http.StatusOK {
		// The browser keeps the page in memory and sends this back, so a report
		// that did not change is not downloaded and drawn again.
		h.Set("ETag", e.etag)
		h.Set("Access-Control-Expose-Headers", "ETag")
		if match := r.Header.Get("If-None-Match"); match != "" && strings.TrimPrefix(match, "W/") == strings.TrimPrefix(e.etag, "W/") {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	h.Set("Content-Type", e.kind)
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		w.WriteHeader(e.status)
		_, _ = w.Write(e.packed)
		return
	}
	w.WriteHeader(e.status)
	if plain, err := gzip.NewReader(bytes.NewReader(e.packed)); err == nil {
		_, _ = io.Copy(w, plain)
	}
}

// heldAnswer is a response that is kept instead of sent.
type heldAnswer struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (a *heldAnswer) Header() http.Header { return a.header }

func (a *heldAnswer) WriteHeader(status int) {
	if a.status == 0 {
		a.status = status
	}
}

func (a *heldAnswer) Write(b []byte) (int, error) {
	a.WriteHeader(http.StatusOK)
	return a.body.Write(b)
}
