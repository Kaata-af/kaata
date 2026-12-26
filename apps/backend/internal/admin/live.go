package admin

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/matee/kaata-backend/internal/httpx"
)

const (
	liveTicketTTL  = 30 * time.Second
	maxLiveTickets = 64
	maxLiveSockets = 16
	liveReadLimit  = 256
)

type liveSubscription struct {
	changed chan struct{}
	// What changed since the last message, guarded by Live.mu.
	topics map[string]struct{}
}

// Live is a single-process, best-effort admin invalidation stream. It carries
// no user or ledger data; clients re-fetch the existing authenticated APIs.
// Polling remains the backstop for missed signals, cron/direct-SQL changes,
// and changes processed by another backend replica. Tickets are also local to
// this process, so a future multi-replica deployment needs sticky routing or a
// shared ticket/broker implementation.
type Live struct {
	ctx          context.Context
	enabled      bool
	mu           sync.Mutex
	tickets      map[string]time.Time
	subs         map[*liveSubscription]struct{}
	pingInterval time.Duration
	writeTimeout time.Duration
	// Cache holds the reports. Whatever the operator changes empties it.
	Cache *Cache
}

// NewLive uses the server shutdown context because http.Server.Shutdown does
// not close hijacked WebSocket connections.
func NewLive(ctx context.Context, enabled bool) *Live {
	return &Live{
		ctx: ctx, enabled: enabled,
		tickets:      make(map[string]time.Time),
		subs:         make(map[*liveSubscription]struct{}),
		pingInterval: 30 * time.Second,
		writeTimeout: 10 * time.Second,
		Cache:        NewCache(),
	}
}

// Ticket is mounted behind AdminKeyMiddleware. Only the short-lived, single-use
// ticket goes in the WebSocket URL; never the persistent administrator key.
func (l *Live) Ticket(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !l.enabled {
		http.NotFound(w, r)
		return
	}
	var random [32]byte
	if _, err := rand.Read(random[:]); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "live ticket unavailable")
		return
	}
	ticket := base64.RawURLEncoding.EncodeToString(random[:])
	now := time.Now()
	l.mu.Lock()
	for token, expiry := range l.tickets {
		if !now.Before(expiry) {
			delete(l.tickets, token)
		}
	}
	status := http.StatusOK
	if l.ctx.Err() != nil {
		status = http.StatusServiceUnavailable
	} else if len(l.tickets) >= maxLiveTickets {
		status = http.StatusTooManyRequests
	} else {
		l.tickets[ticket] = now.Add(liveTicketTTL)
	}
	l.mu.Unlock()
	if status != http.StatusOK {
		httpx.Error(w, status, "live ticket unavailable")
		return
	}
	httpx.JSON(w, http.StatusOK, struct {
		Ticket    string `json:"ticket"`
		ExpiresIn int    `json:"expires_in"`
	}{Ticket: ticket, ExpiresIn: int(liveTicketTTL / time.Second)})
}

func (l *Live) reserve(ticket string) (*liveSubscription, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	expiry, exists := l.tickets[ticket]
	// Consume before upgrade, even when upgrade or capacity checks fail.
	delete(l.tickets, ticket)
	if !exists || !time.Now().Before(expiry) {
		return nil, http.StatusUnauthorized
	}
	if l.ctx.Err() != nil {
		return nil, http.StatusServiceUnavailable
	}
	if len(l.subs) >= maxLiveSockets {
		return nil, http.StatusTooManyRequests
	}
	sub := &liveSubscription{changed: make(chan struct{}, 1), topics: make(map[string]struct{})}
	l.subs[sub] = struct{}{}
	return sub, http.StatusOK
}

func (l *Live) release(sub *liveSubscription) {
	l.mu.Lock()
	delete(l.subs, sub)
	l.mu.Unlock()
}

// Notify never blocks a mutation on a client. One pending invalidation is
// sufficient, so bursts coalesce in each subscriber's one-element mailbox,
// which gathers the topics of all of them.
func (l *Live) Notify(topic string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for sub := range l.subs {
		sub.topics[topic] = struct{}{}
		select {
		case sub.changed <- struct{}{}:
		default:
		}
	}
}

// take empties the mailbox.
func (l *Live) take(sub *liveSubscription) []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	topics := slices.Sorted(maps.Keys(sub.topics))
	clear(sub.topics)
	return topics
}

// Subscribe validates and consumes the ticket before upgrading. Authentication
// is the explicit ticket, not ambient cookies, so cross-origin admin hosting
// is supported without trusting browser origins as authorization.
func (l *Live) Subscribe(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !l.enabled {
		http.NotFound(w, r)
		return
	}
	sub, status := l.reserve(r.URL.Query().Get("ticket"))
	if status != http.StatusOK {
		httpx.Error(w, status, "live subscription unavailable")
		return
	}
	defer l.release(sub)
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{"*"}})
	if err != nil {
		return // Accept writes its own HTTP error; never log the ticket URL.
	}
	defer conn.CloseNow()
	conn.SetReadLimit(liveReadLimit)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stop := context.AfterFunc(l.ctx, cancel)
	defer stop()

	pongs := make(chan struct{}, 1)
	go func() {
		defer cancel()
		for {
			kind, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var msg struct {
				T string `json:"t"`
			}
			if kind == websocket.MessageText && json.Unmarshal(data, &msg) == nil && msg.T == "pong" {
				select {
				case pongs <- struct{}{}:
				default:
				}
			}
		}
	}()
	write := func(kind string, topics ...string) error {
		message, err := json.Marshal(struct {
			T      string   `json:"t"`
			Topics []string `json:"topics,omitempty"`
		}{kind, topics})
		if err != nil {
			return err
		}
		writeCtx, done := context.WithTimeout(ctx, l.writeTimeout)
		defer done()
		return conn.Write(writeCtx, websocket.MessageText, message)
	}
	if write("ready") != nil {
		return
	}
	ticker := time.NewTicker(l.pingInterval)
	defer ticker.Stop()
	missed := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-sub.changed:
			if write("invalidate", l.take(sub)...) != nil {
				return
			}
		case <-pongs:
			missed = 0
		case <-ticker.C:
			if missed >= 2 || write("ping") != nil {
				return
			}
			missed++
		}
	}
}

// NotifyOnSuccess runs inside the global recovery middleware. A panicking or
// failed request therefore cannot announce success. This intentionally tracks
// request completion rather than row changes: duplicate/no-op writes may send
// a harmless extra invalidation, while cron and direct SQL use polling fallback.
func (l *Live) NotifyOnSuccess(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		topic := liveTopic(r.Method, r.URL.Path)
		if !l.enabled || topic == "" {
			next.ServeHTTP(w, r)
			return
		}
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r)
		status := ww.Status()
		if status == 0 || (status >= 200 && status < 400) {
			// The operator sees their own change on the next read, and money at
			// once. Everything else waits until the report is due.
			if topic == liveMoney || strings.HasPrefix(r.URL.Path, "/v1/admin/") {
				l.Cache.Forget()
			}
			l.Notify(topic)
		}
	})
}

// What a change was about. The pages use the same words for what they show
// (TOPICS in live.ts), so a visit does not download the customer list again.
const (
	livePeople     = "people"     // installations, accounts and their activity
	liveLinks      = "links"      // clicks, visits and store taps
	liveLedger     = "ledger"     // kaatas, shared accounts, inventory, hawala
	liveMoney      = "money"      // Gold payments, checkouts and invoices
	liveOutreach   = "outreach"   // messages to people and what came of them
	liveCustomers  = "customers"  // notes and follow-ups
	livePromotions = "promotions" // banners and proposals
)

// liveTopic is "" for a request that changes nothing the admin shows.
func liveTopic(method, path string) string {
	in := func(prefix string) bool { return strings.HasPrefix(path, prefix) }
	switch method {
	case http.MethodGet:
		if path == "/v1/download" || in("/go/") {
			return liveLinks
		}
		return ""
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
	default:
		return ""
	}
	switch path {
	case "/v1/check-in", "/v1/account":
		return livePeople
	case "/v1/visit", "/v1/account/source":
		return liveLinks
	case "/v1/shared", "/v1/sync/push", "/v1/sync/transfer", "/v1/vaults", "/v1/tabs":
		return liveLedger
	case "/v1/sponsor-proposals":
		return livePromotions
	case "/v1/pro/store/webhook":
		return liveMoney
	}
	switch {
	case in("/v1/auth/"), in("/v1/account/"):
		return livePeople
	case in("/v1/vaults/"), in("/v1/tabs/"):
		return liveLedger
	case in("/v1/web-pro/"), in("/v1/admin/pro/"):
		return liveMoney
	case in("/v1/admin/users/"):
		if rest := strings.TrimPrefix(path, "/v1/admin/users/"); strings.Contains(rest, "/pro") {
			return liveMoney
		}
		return livePeople
	case in("/v1/admin/links"), in("/v1/admin/acquisition/"):
		return liveLinks
	case in("/v1/admin/outreach/"):
		return liveOutreach
	case in("/v1/admin/customers"):
		return liveCustomers
	case in("/v1/admin/sponsor-"):
		return livePromotions
	}
	return ""
}
