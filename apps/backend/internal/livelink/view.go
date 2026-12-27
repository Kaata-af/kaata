package livelink

import (
	"bytes"
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"sync"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
	ledger "github.com/matee/kaata-backend/internal/sync"
)

const pageSize = 50

const cacheLimit = 16 << 20

type snapshot struct {
	*ledger.LiveStatement
	mark string
}

type cached struct {
	key, revision [32]byte
	value         *snapshot
	size          int
}

// Only readers already waiting on this build retain its result. This also
// coalesces misses for statements too large to retain in the LRU.
type statementBuild struct {
	done     chan struct{}
	revision [32]byte
	value    *snapshot
}

type statementCache struct {
	mu       sync.Mutex
	lru      list.List
	byKey    map[[32]byte]*list.Element
	building map[[32]byte]*statementBuild
	bytes    int
}

// A hit returns data, a waiter gets a notification channel, and the first
// miss owns the rebuild. The mutex protects bookkeeping only.
func (c *statementCache) acquire(key, rev [32]byte) (*snapshot, *statementBuild) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if e := c.byKey[key]; e != nil {
		item := e.Value.(*cached)
		if item.revision == rev {
			c.lru.MoveToFront(e)
			return item.value, nil
		}
		c.drop(e)
	}
	if ch := c.building[key]; ch != nil {
		return nil, ch
	}
	if c.building == nil {
		c.building = make(map[[32]byte]*statementBuild)
		c.byKey = make(map[[32]byte]*list.Element)
	}
	c.building[key] = &statementBuild{done: make(chan struct{}), revision: rev}
	return nil, nil
}

func (c *statementCache) drop(e *list.Element) {
	item := c.lru.Remove(e).(*cached)
	delete(c.byKey, item.key)
	c.bytes -= item.size
}

func (c *statementCache) finish(key, rev [32]byte, data *snapshot) {
	size := 0
	if data != nil {
		// Account for backing arrays, headers, text and per-link overhead.
		size = 768 + len(data.Shop) + len(data.Person) + cap(data.Entries)*128 + cap(data.Balances)*48
		for _, b := range data.Balances {
			size += len(b.Currency) + len(b.Amount)
		}
		for _, e := range data.Entries {
			size += len(e.Amount) + len(e.Currency) + len(e.Kind) + len(e.Type)
			if e.Note != nil {
				size += 24 + len(*e.Note)
			}
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	build := c.building[key]
	build.value = data
	close(build.done)
	delete(c.building, key)
	if data == nil || size > cacheLimit {
		return
	}
	for c.bytes+size > cacheLimit {
		c.drop(c.lru.Back())
	}
	c.byKey[key] = c.lru.PushFront(&cached{key, rev, data, size})
	c.bytes += size
}

// Hash only the visible rows and balances. A different customer's changes
// may invalidate the book revision but must not interrupt this reader.
func statementMark(data *ledger.LiveStatement) string {
	digest := sha256.New()
	enc := json.NewEncoder(digest)
	_ = enc.Encode(data.Shop)
	_ = enc.Encode(data.Person)
	_ = enc.Encode(data.Balances)
	for i := range data.Entries {
		_ = enc.Encode(&data.Entries[i])
	}
	return base64.RawURLEncoding.EncodeToString(digest.Sum(nil))
}

func (h *Handler) statement(ctx context.Context, nonce []byte) (*snapshot, error) {
	var completed *statementBuild
	for {
		data, wait, err := h.lookup(ctx, nonce, completed)
		if wait == nil {
			return data, err
		}
		// lookup already released its transaction. Recheck authorization in
		// a new snapshot once the first reader finishes (or disconnects).
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-wait.done:
			completed = wait
		}
	}
}

func (h *Handler) lookup(ctx context.Context, nonce []byte, completed *statementBuild) (*snapshot, *statementBuild, error) {
	tx, err := h.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback(ctx)
	// Never cache authorization. Always check the live nonce, book and current
	// owner, including on every older page and cache hit.
	var showNotes bool
	var vault, rel, user, revision string
	err = tx.QueryRow(ctx, `SELECT l.vault_id::text,l.subject_id::text,l.customer_id::text,l.show_notes,
 jsonb_build_array(l.vault_id,l.subject_id,l.customer_id,l.generation,l.show_notes,v.name,v.default_entry_currency,v.legacy_currency,
 (SELECT max(server_seq) FROM events WHERE vault_id=l.vault_id),
 (SELECT max(redacted_at) FROM events WHERE vault_id=l.vault_id AND redacted_at IS NOT NULL),
 (SELECT jsonb_agg(jsonb_build_array(t.id,t.rev,t.closed_at,t.closed_reason,p.role,p.linked_at_ms,p.history_order,
   peer.joined_at,peer.account_bound_once,peer.account_id IS NULL) ORDER BY t.id)
  FROM tab_parties p JOIN tabs t ON t.id=p.tab_id LEFT JOIN tab_parties peer ON peer.tab_id=t.id AND peer.role='b'
  WHERE p.vault_id=l.vault_id AND p.relationship_id=l.subject_id))::text
 FROM live_links l JOIN vaults v USING(vault_id) JOIN accounts a ON a.id=v.owner_account_id
 WHERE l.nonce=$1 AND l.kind='customer' AND v.archived_at IS NULL AND v.purged_at IS NULL AND v.pending_delete_at IS NULL
 AND a.pending_delete_at IS NULL AND a.disabled_at IS NULL`, nonce).Scan(&vault, &rel, &user, &showNotes, &revision)
	if err != nil {
		return nil, nil, err
	}
	key, rev := sha256.Sum256(nonce), sha256.Sum256([]byte(revision))
	if completed != nil && completed.value != nil && completed.revision == rev {
		return completed.value, nil, nil
	}
	if data, wait := h.cache.acquire(key, rev); data != nil || wait != nil {
		return data, wait, nil
	}
	var result *snapshot
	defer func() { h.cache.finish(key, rev, result) }()
	data, err := ledger.ReadLiveStatement(ctx, tx, vault, rel, user, showNotes)
	if err != nil {
		return nil, nil, err
	}
	result = &snapshot{data, statementMark(data)}
	return result, nil, nil
}

func headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		next.ServeHTTP(w, r)
	})
}

type page struct {
	*ledger.LiveStatement
	Older   int    `json:"older,omitempty"`
	Mark    string `json:"mark"`
	Changed bool   `json:"changed"`
	// The page says "51 to 100 of 237". The JSON doesn't have these two.
	total, number int
}

func (h *Handler) view(w http.ResponseWriter, r *http.Request) {
	unavailable := func() { closed(w, r, http.StatusNotFound, gone) }
	// A database that doesn't answer never says that the link was switched off.
	failed := func() {
		w.Header().Set("Retry-After", "10")
		closed(w, r, http.StatusServiceUnavailable, busy)
	}
	nonce := parseToken(chi.URLParam(r, "token"))
	if nonce == nil {
		unavailable()
		return
	}
	n := 0
	if raw := r.URL.Query().Get("page"); raw != "" {
		index, err := strconv.ParseUint(raw, 10, 24)
		if err != nil {
			unavailable()
			return
		}
		n = int(index)
	}
	data, err := h.statement(r.Context(), nonce)
	if errors.Is(err, pgx.ErrNoRows) {
		unavailable()
		return
	}
	if err != nil {
		failed()
		return
	}
	changed := n > 0 && r.URL.Query().Get("mark") != data.mark
	if changed {
		n = 0
	}
	if n > 0 && n*pageSize >= len(data.Entries) {
		unavailable()
		return
	}
	slice := *data.LiveStatement
	end := min((n+1)*pageSize, len(data.Entries))
	slice.Entries = data.Entries[n*pageSize : end]
	result := page{LiveStatement: &slice, Mark: data.mark, Changed: changed, total: len(data.Entries), number: n}
	if end < len(data.Entries) {
		result.Older = n + 1
	}
	if r.URL.Query().Get("format") == "json" {
		httpx.JSON(w, 200, result)
		return
	}
	var buf bytes.Buffer
	if err := render(&buf, result, h.language(r.Context(), nonce, r.Header.Get("Accept-Language"))); err != nil {
		failed()
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write(buf.Bytes())
}
