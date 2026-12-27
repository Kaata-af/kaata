package sync

import (
	"context"
	"encoding/json"
	"errors"
	"hash/fnv"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

// Global across handlers and accounts in this server process. Never queue an
// audit behind another audit or take the last connections from ordinary sync.
var historySlots = make(chan struct{}, 2)

// Never borrow even the first compatibility or membership query from the
// foreground pool. The request pool's free count is only a backpressure hint.
func newHistoryPool(main *pgxpool.Pool) *pgxpool.Pool {
	cfg := main.Config()
	cfg.MinConns, cfg.MinIdleConns, cfg.MaxConns = 0, 0, int32(cap(historySlots))
	if cfg.ConnConfig.RuntimeParams == nil {
		cfg.ConnConfig.RuntimeParams = make(map[string]string)
	}
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "3000"
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		log.Print("history checks disabled: cannot initialize dedicated pool")
		return nil
	}
	return pool
}

func (h *Handler) CloseHistory() {
	if h.historyPool != nil {
		h.historyPool.Close()
	}
}

func historyRollout() int {
	percent, err := strconv.Atoi(os.Getenv("KAATA_HISTORY_CHECK_PERCENT"))
	if err != nil || percent < 0 || percent > 100 {
		return 0
	}
	return percent
}

func historyEnabled(account string, percent int) bool {
	if percent <= 0 {
		return false
	}
	hash := fnv.New32a()
	_, _ = hash.Write([]byte(account))
	return int(hash.Sum32()%100) < percent
}

// All legs of a move, transfer or hawala correction are signed, adjacent
// events. An existing projected leg cannot stand in for its signed envelope.
const historyGroup = `CASE WHEN event_type IN ('entry_created','entry_deleted')
 THEN COALESCE('m'||(payload->>'entry_move_id'), 't'||(payload->>'transfer_id'),
               'h'||(payload->>'hawala_change_id')) END`

// An older snapshot contains the projected entries (including tombstones)
// and relationships, but no log of their creates. Replaying those creates
// would replace later edits. Other operations are identified by event UUID.
// Author vectors omit legacy rows and cannot distinguish redacted holes.
const historyKeys = `
 SELECT server_seq, device_id, ` + historyGroup + ` AS group_id, CASE
   WHEN event_type='entry_created' AND target_id IS NOT NULL AND local_target_id IS NULL
        AND (` + historyGroup + `) IS NULL
     THEN 'e' || target_id::text
   WHEN event_type='person_added' AND relationship_id IS NOT NULL
     THEN 'p' || relationship_id::text
   ELSE 'i' || event_id::text END AS k
 FROM events WHERE vault_id=$1::uuid AND server_seq <= $2 AND redacted_at IS NULL`

type historyKey struct {
	Seq int64  `json:"seq"`
	Key string `json:"key"`
}

// Restrict neighbor lookups to the actual page and at most three positions
// on each side. Include siblings outside the requested bucket or key page,
// but never disclose a redaction or cross the requested prefix.
const historyPage = `WITH page AS MATERIALIZED (
 SELECT * FROM (` + historyKeys + `) keys
 WHERE server_seq > $3 AND left(k,2)=ANY($4::text[]) ORDER BY server_seq LIMIT 513
)
SELECT p.server_seq,p.k, CASE WHEN p.group_id IS NOT NULL THEN (
 SELECT json_agg(json_build_object('seq',s.server_seq,'key',s.k) ORDER BY s.server_seq)
 FROM (` + historyKeys + `) s
 WHERE s.server_seq BETWEEN p.server_seq-3 AND p.server_seq+3
   AND s.device_id=p.device_id AND s.group_id=p.group_id
) END FROM page p ORDER BY p.server_seq`

type historyListing struct {
	historyKey
	Group json.RawMessage `json:"group,omitempty"`
}

const historySummary = `
          SELECT left(k,2), encode(sha256(convert_to(string_agg(k,',' ORDER BY k COLLATE "C"),'UTF8')),'hex')
          FROM (` + historyKeys + `) keys GROUP BY 1`

// HistoryCheck is opt-in. Normal pulls, snapshots and their caches are unchanged.
// One digest per kind and UUID nibble keeps both the response and each mobile
// SQLite string small. Only mismatching partitions require an ID listing.
func (h *Handler) HistoryCheck(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		httpx.Error(w, 401, "authentication required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if !historyEnabled(claims.AccountID, h.historyPercent) || h.historyPool == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	select {
	case historySlots <- struct{}{}:
		defer func() { <-historySlots }()
	default:
		w.WriteHeader(http.StatusNoContent)
		return
	}
	stat := h.svc.pool.Stat()
	if stat.MaxConns()-stat.AcquiredConns() <= 2 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// One wall-clock budget also bounds compatibility, permission and
	// attribution queries. Cancellation is passed to pgx on every call.
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	// Scope every helper to the dedicated pool. Attribution gets a fresh
	// resolver per events request so it never needs foreground invalidations.
	audit := Handler{svc: &Service{pool: h.historyPool}}
	audit.serveHistory(w, r.WithContext(ctx), claims.AccountID)
}

func (h *Handler) serveHistory(w http.ResponseWriter, r *http.Request, account string) {
	ctx := r.Context()
	q := r.URL.Query()
	vault := q.Get("vault_id")
	through, err := strconv.ParseInt(q.Get("through"), 10, 64)
	if _, e := uuid.Parse(vault); e != nil || err != nil || through < 1 {
		httpx.Error(w, 400, "invalid history boundary")
		return
	}
	if !h.allowCurrencyClient(w, r, vault, account) {
		return
	}
	if err := h.svc.checkMembershipFresh(ctx, account, vault); err != nil {
		if errors.Is(err, ErrVisibilityRestricted) || errors.Is(err, ErrNotMember) ||
			errors.Is(err, ErrVaultNotFound) || errors.Is(err, ErrVaultArchived) || errors.Is(err, errReadmittedDeviceRetired) {
			writeMembershipDenied(w, err)
		} else {
			httpx.Error(w, 503, "history unavailable")
		}
		return
	}
	result := map[string]any{"vault_id": vault, "through": through}
	switch q.Get("mode") {
	case "summary":
		rows, err := h.svc.pool.Query(ctx, historySummary, vault, through)
		if err != nil {
			httpx.Error(w, 503, "history unavailable")
			return
		}
		defer rows.Close()
		digests := map[string]string{}
		for rows.Next() {
			var bucket, digest string
			if err := rows.Scan(&bucket, &digest); err != nil {
				httpx.Error(w, 503, "history unavailable")
				return
			}
			digests[bucket] = digest
		}
		if rows.Err() != nil {
			httpx.Error(w, 503, "history unavailable")
			return
		}
		result["digests"] = digests
	case "keys":
		after, err := strconv.ParseInt(q.Get("after"), 10, 64)
		buckets := strings.Split(q.Get("buckets"), ",")
		if err != nil || after < 0 || after >= through || len(buckets) > 48 {
			httpx.Error(w, 400, "invalid history page")
			return
		}
		for _, b := range buckets {
			if len(b) != 2 || !strings.Contains("epi", b[:1]) || !strings.Contains("0123456789abcdef", b[1:]) {
				httpx.Error(w, 400, "invalid history partition")
				return
			}
		}
		rows, err := h.svc.pool.Query(ctx, historyPage, vault, through, after, buckets)
		if err != nil {
			httpx.Error(w, 503, "history unavailable")
			return
		}
		defer rows.Close()
		keys := make([]historyListing, 0, 512)
		for rows.Next() {
			var item historyListing
			if err := rows.Scan(&item.Seq, &item.Key, &item.Group); err != nil {
				httpx.Error(w, 503, "history unavailable")
				return
			}
			keys = append(keys, item)
		}
		if rows.Err() != nil {
			httpx.Error(w, 503, "history unavailable")
			return
		}
		result["has_more"] = len(keys) > 512
		result["keys"] = keys[:min(len(keys), 512)]
	case "events":
		parts := strings.Split(q.Get("seqs"), ",")
		if len(parts) > 100 {
			httpx.Error(w, 400, "too many sequences")
			return
		}
		seqs := make([]int64, 0, len(parts))
		for _, part := range parts {
			n, err := strconv.ParseInt(part, 10, 64)
			if err != nil || n < 1 || n > through {
				httpx.Error(w, 400, "invalid sequence")
				return
			}
			seqs = append(seqs, n)
		}
		rows, err := h.svc.pool.Query(ctx, `SELECT`+pulledEventColumns+` FROM events
          WHERE vault_id=$1::uuid AND redacted_at IS NULL AND server_seq=ANY($2::bigint[]) ORDER BY server_seq`, vault, seqs)
		if err != nil {
			httpx.Error(w, 503, "history unavailable")
			return
		}
		events, err := scanPulledEvents(rows)
		if err != nil {
			httpx.Error(w, 503, "history unavailable")
			return
		}
		if !allowEntryCurrencyEvents(w, r, events) {
			return
		}
		resolver := Service{binding: NewBindingResolver(h.svc.pool)}
		resolver.resolveBindingsOnPulled(ctx, vault, events)
		if ctx.Err() != nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		result["events"] = events
	default:
		httpx.Error(w, 400, "invalid history mode")
		return
	}
	httpx.JSON(w, 200, result)
}
