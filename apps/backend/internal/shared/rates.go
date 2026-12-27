package shared

import (
	"context"
	"log"
	"net/http"
	"slices"
	"strings"

	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rates"
)

// billMarket is whose prices a customer sees. A bill doesn't say which market
// its shop follows, and this is the one people in Afghanistan ask about.
const billMarket = "sarai-shahzada"

// A bill in more currencies than this has no choice of one currency for all.
const maxRateCodes = 24

type rateBoards interface {
	Board(ctx context.Context, source string) (rates.Board, error)
}

// SetRates connects the markets. Without them a bill has only its own amounts.
func (h *Handler) SetRates(boards rateBoards) { h.rates = boards }

// Rates — GET /v1/shared/rates?codes=AFN,USD (PUBLIC, rate-limited). Today's
// rate for every two of these currencies, with its source and its time. A bill
// asks for them only after someone chose to see it in one currency. Nothing
// about the bill is sent, and nothing in the bill changes.
func (h *Handler) Rates(w http.ResponseWriter, r *http.Request) {
	codes := strings.Split(r.URL.Query().Get("codes"), ",")
	slices.Sort(codes)
	codes = slices.Compact(codes)
	if len(codes) < 2 || len(codes) > maxRateCodes || slices.ContainsFunc(codes, func(code string) bool { return !validCurrency(code) }) {
		httpx.Error(w, http.StatusBadRequest, "invalid currencies")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if h.rates == nil {
		httpx.Error(w, http.StatusServiceUnavailable, "no rates")
		return
	}
	// Either source is of use without the other.
	market, marketErr := h.rates.Board(r.Context(), billMarket)
	world, worldErr := h.rates.Board(r.Context(), rates.World)
	if marketErr != nil || worldErr != nil {
		log.Printf("shared: rates: market %v, world %v", marketErr, worldErr)
	}
	found := []rates.Rate{}
	for i, a := range codes {
		for _, b := range codes[i+1:] {
			if rate, ok := rates.Between(billMarket, market, world, a, b); ok {
				found = append(found, rate)
			}
		}
	}
	if len(market.Prices) == 0 && len(world.Prices) == 0 {
		httpx.Error(w, http.StatusServiceUnavailable, "no rates")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	httpx.JSON(w, http.StatusOK, map[string]any{"rates": found})
}
