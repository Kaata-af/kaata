package webpro

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

// App Store and Play payments renew independently of HesabPay. RevenueCat
// verifies the receipts. Neither the app nor a webhook can supply the expiry.
type StoreConfig struct {
	Secret, WebhookToken string
	AllowSandbox         bool
}

func (c StoreConfig) ready() bool {
	return strings.HasPrefix(c.Secret, "sk_") && len(c.Secret) > 16 && tokenPattern.MatchString(c.WebhookToken)
}

type storeSubscription struct {
	Store    string     `json:"store"`
	Expiry   *time.Time `json:"expires_date"`
	Grace    *time.Time `json:"grace_period_expires_date"`
	Refunded *time.Time `json:"refunded_at"`
	Sandbox  *bool      `json:"is_sandbox"`
}
type storeResponse struct {
	Timestamp  int64 `json:"request_date_ms"`
	Subscriber struct {
		Original     string `json:"original_app_user_id"`
		Entitlements map[string]struct {
			Product string     `json:"product_identifier"`
			Expiry  *time.Time `json:"expires_date"`
		} `json:"entitlements"`
		Subscriptions map[string]storeSubscription `json:"subscriptions"`
	} `json:"subscriber"`
}

func (response storeResponse) entitlement(id string, sandbox bool) (*string, *time.Time, error) {
	sub := response.Subscriber
	if response.Timestamp <= 0 || sub.Original == "" || sub.Entitlements == nil || sub.Subscriptions == nil {
		return nil, nil, ErrVerification
	}
	// A restored purchase must remain with the original signed-in Kaata account.
	if sub.Original != id {
		return nil, nil, nil
	}
	e, ok := sub.Entitlements["kaata_pro"]
	if !ok {
		return nil, nil, nil
	}
	item, ok := sub.Subscriptions[e.Product]
	if !ok || item.Sandbox == nil || e.Expiry == nil || item.Expiry == nil {
		return nil, nil, ErrVerification
	}
	if item.Refunded != nil || (*item.Sandbox && !sandbox) {
		return nil, nil, nil
	}
	// The Play base plan may be included after a colon.
	product, _, _ := strings.Cut(e.Product, ":")
	if (product != "kaata_pro_monthly" && product != "kaata_pro_yearly") || (item.Store != "app_store" && item.Store != "play_store") {
		return nil, nil, nil
	}
	until := *item.Expiry
	if e.Expiry.Before(until) {
		until = *e.Expiry
	}
	if item.Grace != nil && item.Grace.After(until) {
		until = *item.Grace
	}
	return &item.Store, &until, nil
}

func (s *Service) refreshCustomer(ctx context.Context, id string) error {
	if !s.cfg.Store.ready() || !ledgerCustomerID(id) {
		return ErrUnavailable
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.revenuecat.com/v1/subscribers/"+id, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.cfg.Store.Secret)
	req.Header.Set("Accept", "application/json")
	res, err := s.storeClient.Do(req)
	if err != nil {
		return ErrUnavailable
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return ErrUnavailable
	}
	var response storeResponse
	if json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(&response) != nil {
		return ErrVerification
	}
	store, until, err := response.entitlement(id, s.cfg.Store.AllowSandbox)
	if err != nil {
		return err
	}
	// Late webhooks and slower parallel reads must never roll back a newer snapshot.
	_, err = s.pool.Exec(ctx, `UPDATE kaata_store_customers SET store=$2,valid_until=$3,checked_ms=$4,
		checkout_id=CASE WHEN $3::timestamptz>NOW() THEN NULL ELSE checkout_id END,
		checkout_until=CASE WHEN $3::timestamptz>NOW() THEN NULL ELSE checkout_until END
		WHERE customer_id=$1::uuid AND checked_ms<$4`, id, store, until, response.Timestamp)
	return err
}

func ledgerCustomerID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed.String() == id
}

func (h *Handler) StoreCustomer(w http.ResponseWriter, r *http.Request) {
	accountID, ok := account(w, r)
	if !ok {
		return
	}
	if !h.svc.cfg.Store.ready() {
		writeError(w, ErrUnavailable, "")
		return
	}
	var id string
	err := h.svc.pool.QueryRow(r.Context(), `INSERT INTO kaata_store_customers(account_id)
 VALUES($1::uuid) ON CONFLICT(account_id) DO UPDATE SET account_id=EXCLUDED.account_id
 RETURNING customer_id::text`, accountID).Scan(&id)
	if err != nil {
		writeError(w, err, "")
		return
	}
	httpx.JSON(w, 200, map[string]string{"customer_id": id})
}

// Serialize new checkout prompts with HesabPay. A purchase that is still
// settling or interrupted by process death keeps a short hold across devices.
func (s *Service) reserveStore(ctx context.Context, accountID, reviewed string) (string, error) {
	if !s.cfg.Store.ready() {
		return "", ErrUnavailable
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err = lockSubscription(ctx, tx, accountID); err != nil {
		return "", err
	}
	prior, err := s.pendingOrder(ctx, tx, accountID)
	if err == nil {
		if livePending(prior, s.now()) || reviewed != prior.ID {
			return "", ErrConflict
		}
	} else if !errors.Is(err, ErrNotFound) {
		return "", err
	} else if reviewed != "" {
		return "", ErrConflict
	}
	checkout := uuid.NewString()
	result, err := tx.Exec(ctx, `UPDATE kaata_store_customers SET checkout_id=$2::uuid,checkout_until=NOW()+INTERVAL '15 minutes'
		WHERE account_id=$1::uuid AND (checkout_until IS NULL OR checkout_until<=NOW()) AND (valid_until IS NULL OR valid_until<=NOW())
		AND NOT EXISTS (SELECT 1 FROM active_kaata_pro WHERE account_id=$1::uuid)`, accountID, checkout)
	if err != nil {
		return "", err
	}
	if result.RowsAffected() != 1 {
		return "", ErrConflict
	}
	return checkout, tx.Commit(ctx)
}

func (h *Handler) ReserveStore(w http.ResponseWriter, r *http.Request) {
	id, ok := account(w, r)
	if !ok {
		return
	}
	var input struct {
		Reviewed string `json:"reviewed_order_id"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&input) != nil {
		writeError(w, ErrInvalid, "")
		return
	}
	checkout, err := h.svc.reserveStore(r.Context(), id, input.Reviewed)
	if err != nil {
		writeError(w, err, "")
		return
	}
	httpx.JSON(w, 200, map[string]string{"checkout_id": checkout})
}

func (h *Handler) CancelStore(w http.ResponseWriter, r *http.Request) {
	id, ok := account(w, r)
	if !ok {
		return
	}
	var input struct {
		ID string `json:"checkout_id"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&input) != nil || !ledgerCustomerID(input.ID) {
		writeError(w, ErrInvalid, "")
		return
	}
	_, err := h.svc.pool.Exec(r.Context(), `UPDATE kaata_store_customers SET checkout_id=NULL,checkout_until=NULL
		WHERE account_id=$1::uuid AND checkout_id=$2::uuid`, id, input.ID)
	if err != nil {
		writeError(w, err, "")
		return
	}
	httpx.JSON(w, 200, map[string]bool{"ok": true})
}

func (h *Handler) RefreshStore(w http.ResponseWriter, r *http.Request) {
	accountID, ok := account(w, r)
	if !ok {
		return
	}
	var id string
	err := h.svc.pool.QueryRow(r.Context(), `SELECT customer_id::text FROM kaata_store_customers WHERE account_id=$1::uuid`, accountID).Scan(&id)
	if err == nil {
		err = h.svc.refreshCustomer(r.Context(), id)
	}
	if err != nil {
		writeError(w, ErrUnavailable, "")
		return
	}
	h.Status(w, r)
}

// Handle renewals, expirations, refunds and transfers even with no app running.
// An authenticated event is only an instruction to re-read known customers.
func (h *Handler) StoreWebhook(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	cfg := h.svc.cfg.Store
	if !cfg.ready() || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+cfg.WebhookToken)) != 1 {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	var input struct {
		Event struct {
			User     string   `json:"app_user_id"`
			Original string   `json:"original_app_user_id"`
			From     []string `json:"transferred_from"`
			To       []string `json:"transferred_to"`
			Aliases  []string `json:"aliases"`
		} `json:"event"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10)).Decode(&input) != nil {
		w.WriteHeader(400)
		return
	}
	e := input.Event
	ids := append([]string{e.User, e.Original}, e.From...)
	ids = append(ids, e.To...)
	ids = append(ids, e.Aliases...)
	seen := make(map[string]bool)
	for _, id := range ids {
		if seen[id] || !ledgerCustomerID(id) {
			continue
		}
		seen[id] = true
		var known string
		err := h.svc.pool.QueryRow(r.Context(), `SELECT customer_id::text FROM kaata_store_customers WHERE customer_id=$1::uuid`, id).Scan(&known)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil || h.svc.refreshCustomer(r.Context(), known) != nil {
			w.WriteHeader(503)
			return
		}
	}
	w.WriteHeader(http.StatusOK)
}
