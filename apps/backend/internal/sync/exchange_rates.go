package sync

import (
	"context"
	"errors"
	"io"
	"log"
	"math/big"
	"net/http"
	"regexp"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rates"
)

const (
	noRates  = "off"
	ownRates = "own"
	// One for every currency a kaata can hold, and some to spare.
	maxOwnRates = 200
)

var (
	errRateSettingsConflict = errors.New("The exchange rates were changed somewhere else. Reload them before saving.")
	ratePairPattern         = regexp.MustCompile(`^[A-Z]{3}/[A-Z]{3}$`)
	ratePattern             = regexp.MustCompile(`^(0|[1-9][0-9]{0,11})(\.[0-9]{1,12})?$`)
)

// rateChoice is what a kaata decided about exchange rates. They are off until
// someone switches them on, and even then nothing in the ledger is converted:
// clients only show the prices and what an amount comes to.
type rateChoice struct {
	// off, own, world or one of the markets.
	Source string `json:"source"`
	// Prices are shown in this currency, and so is the combined total.
	Currency string `json:"currency"`
	Total    bool   `json:"total"`
	// Prices the kaata set by hand, by pair. They win over the market's.
	Own map[string]ownRate `json:"own"`
}

type ownRate struct {
	Buy  string `json:"buy"`
	Sell string `json:"sell"`
	At   int64  `json:"at"`
}

type rateSettings struct {
	Revision int64 `json:"revision"`
	rateChoice
}

type exchangeRates struct {
	Settings  rateSettings `json:"settings"`
	CanManage bool         `json:"can_manage"`
	Market    *rates.Board `json:"market"`
	World     *worldPrices `json:"world"`
}

// worldPrices are how much of each currency one dollar buys.
type worldPrices struct {
	CheckedAt int64             `json:"checked_at"`
	Failed    bool              `json:"failed"`
	At        int64             `json:"at"`
	PerDollar map[string]string `json:"per_dollar"`
}

func knownRateSource(source string) bool {
	return source == noRates || source == ownRates || source == rates.World || rates.IsMarket(source)
}

func parseRateSettings(raw []byte, in *rateSettings) bool {
	return decodeBookObject(raw, map[string]any{
		"revision": &in.Revision, "source": &in.Source, "currency": &in.Currency, "total": &in.Total, "own": &in.Own,
	}) && in.Revision >= 0 && in.Revision < maxJavaScriptSafeInteger && knownRateSource(in.Source) &&
		currencyCodePattern.MatchString(in.Currency) && !gold.Metal(in.Currency) && validOwnRates(in.Own)
}

func validOwnRates(own map[string]ownRate) bool {
	if len(own) > maxOwnRates {
		return false
	}
	for pair, price := range own {
		if !ratePairPattern.MatchString(pair) || pair[:3] == pair[4:] || price.At <= 0 || price.At > maxJavaScriptSafeInteger ||
			!ratePattern.MatchString(price.Buy) || !ratePattern.MatchString(price.Sell) {
			return false
		}
		buy, _ := new(big.Rat).SetString(price.Buy)
		sell, _ := new(big.Rat).SetString(price.Sell)
		if buy.Sign() <= 0 || sell.Cmp(buy) < 0 {
			return false
		}
	}
	return true
}

type rateBoards interface {
	Board(ctx context.Context, source string) (rates.Board, error)
}

// SetRates connects the markets. Without them a kaata can still set its own prices.
func (s *Service) SetRates(boards rateBoards) { s.rates = boards }

func (h *Handler) ExchangeRates(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault := chi.URLParam(r, "vault_id")
	var change *rateSettings
	valid := ledgerUUID(vault)
	if valid && r.Method == http.MethodPut {
		change = new(rateSettings)
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		valid = err == nil && parseRateSettings(raw, change)
	}
	if !valid {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_exchange_rates", "Invalid exchange rates.")
		return
	}
	reply, err := h.svc.exchangeRates(r.Context(), vault, claims.AccountID, claims.InstallID, change)
	if errors.Is(err, errRateSettingsConflict) {
		httpx.ErrorCode(w, http.StatusConflict, "exchange_rates_conflict", err.Error())
		return
	}
	writeTransactionResponse(w, reply, err)
}

func (s *Service) exchangeRates(ctx context.Context, vault, account, device string, change *rateSettings) (*exchangeRates, error) {
	reply, err := s.rateSettings(ctx, vault, account, device, change)
	if err != nil {
		return nil, err
	}
	// Outside services are asked only for a kaata that follows one, and never
	// while its rows are locked.
	source := reply.Settings.Source
	if s.rates == nil || source == noRates || source == ownRates {
		return reply, nil
	}
	if rates.IsMarket(source) {
		board, err := s.rates.Board(ctx, source)
		if err != nil {
			return nil, err
		}
		reply.Market = &board
	}
	// Markets don't quote every currency. The world's rates fill the gaps.
	world, err := s.rates.Board(ctx, rates.World)
	if err != nil {
		return nil, err
	}
	reply.World = &worldPrices{CheckedAt: world.CheckedAt, Failed: world.Failed}
	reply.World.PerDollar, reply.World.At = world.PerDollar()
	return reply, nil
}

func (s *Service) rateSettings(ctx context.Context, vault, account, device string, change *rateSettings) (*exchangeRates, error) {
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	if change != nil {
		opts = pgx.TxOptions{IsoLevel: pgx.ReadCommitted}
	}
	tx, err := s.pool.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Anyone who sees the whole kaata can see its prices.
	if _, err := bookPermissions(ctx, tx, vault, account, device, change != nil); err != nil {
		return nil, err
	}
	reply := &exchangeRates{}
	if reply.CanManage, err = managesVaultSettings(ctx, tx, vault, account); err != nil {
		return nil, err
	}
	if change == nil {
		reply.Settings, err = readRateSettings(ctx, tx, vault)
		return reply, err
	}
	if !reply.CanManage {
		return nil, errTransactionDenied
	}
	if err := saveRateSettings(ctx, tx, vault, change); err != nil {
		return nil, err
	}
	reply.Settings = *change
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	s.NotifyLive(vault)
	return reply, nil
}

func readRateSettings(ctx context.Context, tx pgx.Tx, vault string) (rateSettings, error) {
	in := rateSettings{rateChoice: rateChoice{Source: noRates}}
	err := tx.QueryRow(ctx, `SELECT revision,data FROM exchange_rate_settings WHERE vault_id=$1::uuid`, vault).
		Scan(&in.Revision, &in.rateChoice)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	if in.Own == nil {
		in.Own = map[string]ownRate{}
	}
	if err == nil && !knownRateSource(in.Source) {
		log.Printf("exchange rates: unknown source %q", in.Source)
		in.Source = noRates
	}
	return in, err
}

func saveRateSettings(ctx context.Context, tx pgx.Tx, vault string, in *rateSettings) error {
	var row pgx.Row
	if in.Revision == 0 {
		row = tx.QueryRow(ctx, `INSERT INTO exchange_rate_settings(vault_id,revision,data) VALUES ($1::uuid,1,$2)
			ON CONFLICT (vault_id) DO NOTHING RETURNING revision`, vault, in.rateChoice)
	} else {
		row = tx.QueryRow(ctx, `UPDATE exchange_rate_settings SET revision=revision+1,data=$2
			WHERE vault_id=$1::uuid AND revision=$3 RETURNING revision`, vault, in.rateChoice, in.Revision)
	}
	err := row.Scan(&in.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return errRateSettingsConflict
	}
	return err
}
