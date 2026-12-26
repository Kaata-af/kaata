package admin

import (
	"context"
	"fmt"
	"sync"

	lru "github.com/hashicorp/golang-lru/v2"
	"github.com/jackc/pgx/v5"

	ksync "github.com/matee/kaata-backend/internal/sync"
)

// Reading a phone number against every country's rules is the slowest part of
// the outreach list, and the answer for a number never changes.
var (
	phoneKeys  = mustLRU[string, phoneKey](200_000)
	phoneFacts = mustLRU[string, OutreachNumber](200_000)
)

type phoneKey struct {
	key string
	ok  bool
}

func mustLRU[K comparable, V any](size int) *lru.Cache[K, V] {
	cache, err := lru.New[K, V](size)
	if err != nil {
		panic(err)
	}
	return cache
}

// normalizeOutreachPhone is the canonical key: digits only with a leading +,
// from parsing and formatting the number (readOutreachPhone).
func normalizeOutreachPhone(s string) (string, bool) {
	if known, ok := phoneKeys.Get(s); ok {
		return known.key, known.ok
	}
	key, ok := readOutreachPhone(s)
	phoneKeys.Add(s, phoneKey{key, ok})
	return key, ok
}

func describeOutreachNumber(phone string) OutreachNumber {
	if known, ok := phoneFacts.Get(phone); ok {
		return known
	}
	number := readOutreachNumber(phone)
	phoneFacts.Add(phone, number)
	return number
}

// foldCache remembers what each kaata's event log folds to. An event is never
// edited: it is added, redacted or deleted. Each of those changes the number of
// readable events or the sum of their sequence numbers, so an equal stamp means
// an equal log, and only the kaatas that changed are folded again.
type foldCache struct {
	mu    sync.Mutex
	folds map[string]stampedFold
}

type stampedFold struct {
	stamp foldStamp
	fold  *outreachFold
}

type foldStamp struct {
	events, sum, last int64
	legacyCurrency    string
	currency          string
}

// foldVaults sets the fold of every listed vault, read in tx's snapshot. A fold
// is shared between requests, so nobody may write to one.
func (s *Service) foldVaults(ctx context.Context, tx pgx.Tx, order []string, vaults map[string]*outreachVault) error {
	stamps := make(map[string]foldStamp, len(order))
	rows, err := tx.Query(ctx, `
		SELECT v.vault_id::text, COALESCE(v.legacy_currency, ''), COALESCE(e.events, 0), COALESCE(e.total, 0), COALESCE(e.last, 0)
		FROM vaults v LEFT JOIN (
			SELECT vault_id, COUNT(*) AS events, SUM(server_seq)::bigint AS total, MAX(server_seq) AS last
			FROM events WHERE redacted_at IS NULL GROUP BY vault_id
		) e USING (vault_id)`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var id string
		var stamp foldStamp
		if err := rows.Scan(&id, &stamp.legacyCurrency, &stamp.events, &stamp.sum, &stamp.last); err != nil {
			rows.Close()
			return err
		}
		if vault := vaults[id]; vault != nil {
			stamp.currency = vault.currency
			stamps[id] = stamp
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	s.folds.mu.Lock()
	known := s.folds.folds
	s.folds.mu.Unlock()
	next := make(map[string]stampedFold, len(order))
	for _, id := range order {
		stamp := stamps[id]
		fold := known[id]
		if fold.fold == nil || fold.stamp != stamp {
			p, err := ksync.LoadVaultProjection(ctx, tx, id)
			if err != nil {
				return fmt.Errorf("fold vault %s: %w", id, err)
			}
			f := foldOutreachVault(p, vaults[id].currency)
			fold = stampedFold{stamp: stamp, fold: &f}
		}
		next[id] = fold
		vaults[id].fold = fold.fold
	}
	// The map is replaced, never changed: another request may be reading it.
	// Kaatas that are gone from the report leave the memory with it.
	s.folds.mu.Lock()
	s.folds.folds = next
	s.folds.mu.Unlock()
	return nil
}
