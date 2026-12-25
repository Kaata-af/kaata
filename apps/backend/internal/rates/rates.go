// Package rates keeps the newest exchange rates of the markets a kaata can
// follow. Nothing is requested until someone in a kaata that switched them on
// asks, and one answer then serves every kaata for a while.
package rates

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// World has mid-market rates for nearly every currency, once a day.
const World = "world"

const (
	marketAge = 15 * time.Minute
	worldAge  = 6 * time.Hour
	// A source that did not answer is asked again soon, but not by everyone.
	retryAge = 2 * time.Minute
	patience = 6 * time.Second
)

// The boards sarafi.af publishes, free and without a key.
var markets = []string{"sarai-shahzada", "khorasan-market", "da-afg-bank"}

// IsMarket tells a board from the other choices.
func IsMarket(source string) bool { return slices.Contains(markets, source) }

// Price is for one unit of a pair's first currency, in the second. The market
// buys at Buy and sells at Sell.
type Price struct {
	Buy  string `json:"buy"`
	Sell string `json:"sell"`
	// The sell price before the last change.
	Was string `json:"was,omitempty"`
	At  int64  `json:"at"`
}

// Board is what a source said the last time it answered. Its prices stay when
// a later request fails.
type Board struct {
	CheckedAt int64            `json:"checked_at"`
	Failed    bool             `json:"failed"`
	Prices    map[string]Price `json:"prices"`
}

type Service struct {
	pool                *pgxpool.Pool
	client              *http.Client
	marketURL, worldURL string
	// One request per source at a time. Whoever waits finds a fresh answer.
	gates map[string]chan struct{}
}

func NewService(pool *pgxpool.Pool) *Service {
	s := &Service{
		pool:      pool,
		marketURL: "https://sarafi.af/api/exchange-rates/",
		worldURL:  "https://open.er-api.com/v6/latest/USD",
		client: &http.Client{
			Timeout:       patience,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		gates: map[string]chan struct{}{World: make(chan struct{}, 1)},
	}
	for _, market := range markets {
		s.gates[market] = make(chan struct{}, 1)
	}
	return s
}

// Board returns the newest prices of a source, asking it first when the ones
// we have are old. A source that does not answer leaves the old ones.
func (s *Service) Board(ctx context.Context, source string) (Board, error) {
	if s.gates[source] == nil {
		return Board{}, fmt.Errorf("unknown rate source %q", source)
	}
	if err := s.refresh(ctx, source); err != nil {
		return Board{}, err
	}
	return s.read(ctx, source)
}

func (s *Service) refresh(ctx context.Context, source string) error {
	select {
	case s.gates[source] <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-s.gates[source] }()
	age := marketAge
	if source == World {
		age = worldAge
	}
	var recent bool
	err := s.pool.QueryRow(ctx, `SELECT checked_at>now()-CASE WHEN answered_at=checked_at THEN $2::int ELSE $3::int END*interval '1 second'
		FROM rate_sources WHERE source=$1`, source, int(age.Seconds()), int(retryAge.Seconds())).Scan(&recent)
	if recent || (err != nil && !errors.Is(err, pgx.ErrNoRows)) {
		return err
	}
	// Someone who closes the page should not leave the others without prices.
	ctx = context.WithoutCancel(ctx)
	quotes, problem := s.ask(ctx, source)
	if problem != nil {
		log.Printf("exchange rates: %s did not answer: %v", source, problem)
	}
	return s.save(ctx, source, quotes, problem == nil)
}

func (s *Service) ask(ctx context.Context, source string) ([]quote, error) {
	if source == World {
		return s.askWorld(ctx)
	}
	quotes, err := s.askMarket(ctx, source)
	if err != nil {
		return nil, err
	}
	// Without the world's rates the last accepted prices still catch most
	// typing mistakes, so a board never waits for them.
	world, err := s.Board(ctx, World)
	if err != nil {
		return nil, err
	}
	last, err := s.read(ctx, source)
	if err != nil {
		return nil, err
	}
	good := quotes[:0]
	for _, q := range quotes {
		if q.plausible(worldRate(world, q.pair), middle(last.Prices[q.pair])) {
			good = append(good, q)
		} else {
			log.Printf("exchange rates: skipped %s %s: %s to %s", source, q.pair, decimal(q.buy), decimal(q.sell))
		}
	}
	if len(good) == 0 {
		return nil, errors.New("no usable price")
	}
	return good, nil
}

func (s *Service) save(ctx context.Context, source string, quotes []quote, answered bool) error {
	pairs, buys, sells, times := []string{}, []string{}, []string{}, []time.Time{}
	for _, q := range quotes {
		pairs, buys = append(pairs, q.pair), append(buys, decimal(q.buy))
		sells, times = append(sells, decimal(q.sell)), append(times, q.at)
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `INSERT INTO market_rates AS old(source,pair,buy,sell,quoted_at)
		SELECT $1,q.pair,q.buy::numeric,q.sell::numeric,LEAST(q.at,now())
		FROM unnest($2::text[],$3::text[],$4::text[],$5::timestamptz[]) AS q(pair,buy,sell,at)
		ON CONFLICT (source,pair) DO UPDATE SET buy=EXCLUDED.buy,sell=EXCLUDED.sell,quoted_at=EXCLUDED.quoted_at,
		 was=CASE WHEN old.sell=EXCLUDED.sell THEN old.was ELSE old.sell END`,
		source, pairs, buys, sells, times); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO rate_sources(source,checked_at,answered_at)
		VALUES ($1,now(),CASE WHEN $2 THEN now() END)
		ON CONFLICT (source) DO UPDATE SET checked_at=now(),
		 answered_at=CASE WHEN $2 THEN now() ELSE rate_sources.answered_at END`, source, answered); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// read leaves out what a board stopped quoting long ago.
func (s *Service) read(ctx context.Context, source string) (Board, error) {
	board := Board{Prices: map[string]Price{}}
	err := s.pool.QueryRow(ctx, `SELECT COALESCE((extract(epoch FROM answered_at)*1000)::bigint,0),
		answered_at IS DISTINCT FROM checked_at FROM rate_sources WHERE source=$1`, source).
		Scan(&board.CheckedAt, &board.Failed)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return board, err
	}
	rows, err := s.pool.Query(ctx, `SELECT pair,buy::text,sell::text,COALESCE(was::text,''),
		(extract(epoch FROM quoted_at)*1000)::bigint
		FROM market_rates WHERE source=$1 AND quoted_at>now()-interval '45 days'`, source)
	if err != nil {
		return board, err
	}
	var pair string
	var p Price
	_, err = pgx.ForEachRow(rows, []any{&pair, &p.Buy, &p.Sell, &p.Was, &p.At}, func() error {
		board.Prices[pair] = p
		return nil
	})
	return board, err
}

// PerDollar is the short form of the world's board: how much of each currency
// one dollar buys, and since when.
func (b Board) PerDollar() (map[string]string, int64) {
	prices, newest := make(map[string]string, len(b.Prices)), int64(0)
	for pair, price := range b.Prices {
		prices[strings.TrimPrefix(pair, "USD/")] = price.Sell
		newest = max(newest, price.At)
	}
	return prices, newest
}
