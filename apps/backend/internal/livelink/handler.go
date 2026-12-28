// Package livelink publishes revocable, read-only customer statements.
package livelink

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/httprate"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	ledger "github.com/matee/kaata-backend/internal/sync"
)

const publicPath = "/v3/live/"
const managePath = "/v1/vaults/{vault_id}/live-links/{relationship_id}"

type Handler struct {
	pool  *pgxpool.Pool
	base  string
	cache statementCache
}

func New(pool *pgxpool.Pool, web, share string) *Handler {
	if share == "" {
		share = web
	}
	return &Handler{pool: pool, base: strings.TrimRight(share, "/")}
}

// Caddy forwards the visitor address, but a direct caller can write this
// header too. Keep it inside the real address's budget. Rotating the header
// can buy a caller up to 3,000 reads a minute, all on their own address.
func visitorKey(r *http.Request) (string, error) {
	address, err := httprate.KeyByIP(r) // httpx.RealIP already ran
	values := r.Header.Values("X-Kaata-Visitor-IP")
	if err != nil || len(values) != 1 {
		return address, err
	}
	visitor := net.ParseIP(strings.TrimSpace(values[0]))
	if visitor == nil {
		return address, nil
	}
	if visitor.To4() == nil {
		visitor = visitor.Mask(net.CIDRMask(64, 128)) // same IPv6 grouping as httprate
	}
	return address + "|" + visitor.String(), nil
}

func (h *Handler) Public(r chi.Router) {
	perVisitor := httprate.Limit(300, time.Minute, httprate.WithKeyFuncs(visitorKey))
	perLink := httprate.Limit(600, time.Minute, httprate.WithKeyFuncs(func(r *http.Request) (string, error) {
		// Do not retain bearer addresses in the rate limiter.
		sum := sha256.Sum256([]byte(chi.URLParam(r, "token")))
		return string(sum[:]), nil
	}))
	r.With(headers, httpx.RateLimitPerIP(3000, time.Minute), perVisitor, perLink).Get(publicPath+"{token}", h.view)
}
func (h *Handler) Protected(r chi.Router) {
	links := r.With(httpx.RateLimitPerAccount(120, time.Minute))
	links.Get(managePath, h.manage)
	links.Post(managePath, h.manage)
}

func parseToken(token string) []byte {
	if len(token) != base64.RawURLEncoding.EncodedLen(24) {
		return nil
	}
	raw, err := base64.RawURLEncoding.Strict().DecodeString(token)
	if err != nil || len(raw) != 24 {
		return nil
	}
	return raw
}

type state struct {
	Active     bool    `json:"active"`
	ShowNotes  bool    `json:"show_notes"`
	URL        *string `json:"url"`
	Generation int64   `json:"generation"`
}
type change struct {
	Action   string `json:"action"`
	Request  string `json:"request_id"`
	Expected *int64 `json:"expected_generation,omitempty"`
}

var errLinkChanged = errors.New("link_changed")

func (op change) guarded() bool {
	return op.Action == "notes_on" || op.Action == "renew" || op.Action == "create"
}

func validID(s string) bool {
	id, err := uuid.Parse(s)
	return err == nil && id != uuid.Nil && id.String() == s
}

func (h *Handler) manage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	vault, rel := chi.URLParam(r, "vault_id"), chi.URLParam(r, "relationship_id")
	fail := func(status int, code string) { httpx.JSON(w, status, map[string]string{"error_code": code}) }
	if !ok || !validID(claims.AccountID) || !validID(claims.InstallID) {
		fail(401, "sign_in_needed")
		return
	}
	if !validID(vault) || !validID(rel) {
		fail(400, "unavailable")
		return
	}
	var op change
	if r.Method == http.MethodPost {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
		dec.DisallowUnknownFields()
		if dec.Decode(&op) != nil || dec.Decode(new(any)) != io.EOF || !validID(op.Request) ||
			(!op.guarded() && op.Action != "off" && op.Action != "notes_off") ||
			(op.guarded() && (op.Expected == nil || *op.Expected < 0)) {
			fail(400, "unavailable")
			return
		}
	}
	result, err := h.apply(r.Context(), claims, vault, rel, op)
	switch {
	case errors.Is(err, ledger.ErrNotMember), errors.Is(err, ledger.ErrVisibilityRestricted):
		fail(403, "not_allowed")
	case errors.Is(err, ledger.ErrLiveCustomerMissing):
		fail(409, "not_synced")
	case errors.Is(err, errLinkChanged):
		fail(409, "link_changed")
	case errors.Is(err, pgx.ErrNoRows):
		fail(404, "unavailable")
	case err != nil:
		fail(503, "unavailable")
	default:
		httpx.JSON(w, 200, result)
	}
}

func (h *Handler) apply(ctx context.Context, claims *auth.SessionClaims, vault, rel string, op change) (state, error) {
	var opts pgx.TxOptions
	if op.Action == "" {
		opts = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	}
	tx, err := h.pool.BeginTx(ctx, opts)
	if err != nil {
		return state{}, err
	}
	defer tx.Rollback(ctx)
	// The publication lock serializes phones, pushes and changes to permissions.
	user, err := ledger.LiveCustomer(ctx, tx, vault, rel, claims.AccountID, claims.InstallID, op.Action)
	if err != nil {
		return state{}, err
	}
	var saved string
	var nonce []byte
	var result state
	err = tx.QueryRow(ctx, `SELECT customer_id::text,nonce,generation,show_notes FROM live_links WHERE vault_id=$1 AND kind='customer' AND subject_id=$2`, vault, rel).Scan(&saved, &nonce, &result.Generation, &result.ShowNotes)
	if errors.Is(err, pgx.ErrNoRows) {
		if op.Action == "" {
			return result, nil
		}
		if op.Action != "create" {
			return state{}, pgx.ErrNoRows
		}
		_, err = tx.Exec(ctx, `INSERT INTO live_links(vault_id,kind,subject_id,customer_id) VALUES($1,'customer',$2,$3)`, vault, rel, user)
		saved = user
	}
	if err != nil {
		return state{}, err
	}
	if user != "" && user != saved {
		return state{}, pgx.ErrNoRows
	}
	if op.Action != "" {
		var previous string
		var generation int64
		err = tx.QueryRow(ctx, `SELECT action,generation FROM live_link_requests WHERE vault_id=$1 AND kind='customer' AND subject_id=$2 AND request_id=$3`, vault, rel, op.Request).Scan(&previous, &generation)
		switch {
		case err == nil:
			// A stale retry must neither revive a retired address nor rotate again.
			if previous != op.Action || generation != result.Generation {
				return state{}, pgx.ErrNoRows
			}
		case !errors.Is(err, pgx.ErrNoRows):
			return state{}, err
		default:
			// Check first delivery under the publication lock, after replaying
			// receipts. A successful retry still names the pre-change generation.
			if op.guarded() && (op.Expected == nil || *op.Expected != result.Generation) {
				// Two phones creating from the same inactive state can share
				// the single new address. Never cross a renewal or an off.
				if op.Action != "create" || nonce == nil || op.Expected == nil || *op.Expected != result.Generation-1 {
					return state{}, errLinkChanged
				}
				if *op.Expected != 0 {
					var wasOff bool
					err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM live_link_requests
					 WHERE vault_id=$1 AND kind='customer' AND subject_id=$2 AND generation=$3 AND action='off')`, vault, rel, *op.Expected).Scan(&wasOff)
					if err != nil {
						return state{}, err
					}
					if !wasOff {
						return state{}, errLinkChanged
					}
				}
			}
			if nonce == nil && op.Action != "create" && op.Action != "off" {
				return state{}, pgx.ErrNoRows
			}
			changed := false
			switch op.Action {
			case "create", "renew":
				if op.Action == "renew" || nonce == nil {
					nonce = make([]byte, 24)
					if _, err = rand.Read(nonce); err != nil {
						return state{}, err
					}
					changed, result.ShowNotes = true, false
				}
			case "off":
				changed, nonce, result.ShowNotes = nonce != nil, nil, false
			case "notes_on", "notes_off":
				want := op.Action == "notes_on"
				changed, result.ShowNotes = result.ShowNotes != want, want
			}
			if changed {
				result.Generation++
				_, err = tx.Exec(ctx, `UPDATE live_links SET nonce=$3,generation=$4,show_notes=$5 WHERE vault_id=$1 AND kind='customer' AND subject_id=$2`, vault, rel, nonce, result.Generation, result.ShowNotes)
				if err != nil {
					return state{}, err
				}
			}
			_, err = tx.Exec(ctx, `INSERT INTO live_link_requests(vault_id,kind,subject_id,request_id,action,generation) VALUES($1,'customer',$2,$3,$4,$5)`, vault, rel, op.Request, op.Action, result.Generation)
			if err != nil {
				return state{}, err
			}
		}
	}
	result.Active = nonce != nil
	if result.Active && user != "" {
		address := h.base + publicPath + base64.RawURLEncoding.EncodeToString(nonce)
		result.URL = &address
	}
	return result, tx.Commit(ctx)
}
