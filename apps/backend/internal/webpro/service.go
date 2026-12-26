package webpro

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	pool          *pgxpool.Pool
	cfg           Config
	gateway       gateway
	now           func() time.Time
	foreignClient *http.Client
	storeClient   *http.Client
}

func NewService(pool *pgxpool.Pool, cfg Config) *Service {
	cfg = normalizeConfig(cfg)
	return &Service{
		pool: pool, cfg: cfg, gateway: newHesabPay(cfg),
		foreignClient: newForeignWebhookClient(),
		storeClient: &http.Client{
			Timeout:       8 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
		},
		now: func() time.Time { return time.Now().UTC() },
	}
}

func (s *Service) ownsWebhookOrder(ctx context.Context, id string) (bool, error) {
	var known bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM web_pro_orders WHERE id=$1::uuid)`, id).Scan(&known)
	return known, err
}

func (s *Service) Status(ctx context.Context, accountID string) (Status, error) {
	now := s.now()
	var paid, complimentary *time.Time
	var store *string
	var storePending bool
	err := s.pool.QueryRow(ctx, `SELECT
		GREATEST((SELECT valid_until FROM web_pro_subscriptions WHERE account_id=$1::uuid),
		         (SELECT valid_until FROM kaata_store_customers WHERE account_id=$1::uuid)),
		(SELECT store FROM kaata_store_customers WHERE account_id=$1::uuid AND valid_until>$2),
		EXISTS(SELECT 1 FROM kaata_store_customers WHERE account_id=$1::uuid AND checkout_until>$2),
		(SELECT expires_at FROM web_pro_manual_grants
		 WHERE account_id=$1::uuid AND revoked_at IS NULL AND expires_at>$2
		 ORDER BY expires_at DESC LIMIT 1)`, accountID, now).Scan(&paid, &store, &storePending, &complimentary)
	if err != nil {
		return Status{}, err
	}
	status := statusAt(utcTime(effectiveProExpiry(paid, complimentary)), checkoutReady(s.cfg), now)
	status.PaidExpiresAt = utcTime(paid)
	status.StoreReady, status.ActiveStore = s.cfg.Store.ready(), store
	status.StorePending = storePending
	if store != nil || storePending {
		status.CheckoutReady = false
	}
	if status.CheckoutReady {
		status.CheckoutHosts = append([]string{}, s.cfg.CheckoutHosts...)
	}
	pending, err := s.pendingOrder(ctx, s.pool, accountID)
	if err == nil {
		status.PendingOrderID = &pending.ID
	} else if !errors.Is(err, ErrNotFound) {
		return Status{}, err
	}
	return status, nil
}

const orderColumns = `id::text,account_id::text,request_id::text,plan_id,status,amount_minor,currency,duration_months,item_name,return_origin,provider_session_id,checkout_url,checkout_expires_at,created_at,cancelled_at IS NOT NULL`

func scanOrder(row pgx.Row) (Order, error) {
	var out Order
	err := row.Scan(&out.ID, &out.accountID, &out.requestID, &out.PlanID, &out.Status, &out.AmountMinor, &out.Currency, &out.durationMonths, &out.itemName, &out.returnOrigin, &out.sessionID, &out.CheckoutURL, &out.ExpiresAt, &out.CreatedAt, &out.cancelled)
	if errors.Is(err, pgx.ErrNoRows) {
		return Order{}, ErrNotFound
	}
	out.CreatedAt = out.CreatedAt.UTC()
	if out.ExpiresAt != nil {
		normalized := out.ExpiresAt.UTC()
		out.ExpiresAt = &normalized
	}
	return out, err
}

func (s *Service) GetOrder(ctx context.Context, accountID, id string) (Order, error) {
	if _, err := uuid.Parse(id); err != nil {
		return Order{}, ErrNotFound
	}
	order, err := scanOrder(s.pool.QueryRow(ctx, `SELECT `+orderColumns+` FROM web_pro_orders WHERE id=$1::uuid AND account_id=$2::uuid`, id, accountID))
	if err != nil {
		return Order{}, err
	}
	if order.cancelled {
		// Its Gold is gone too, so an old link must not confirm the payment.
		order.Status = "failed"
	}
	if !checkoutReady(s.cfg) || !livePending(order, s.now()) {
		// Hide the link while checkout is switched off or the link has expired,
		// without changing the stored order. A payment that was already
		// submitted can still settle.
		order.CheckoutURL = nil
	}
	if order.CheckoutURL != nil && !validCheckoutURL(*order.CheckoutURL, s.cfg.CheckoutHosts) {
		order.CheckoutURL = nil
	}
	// Clients ask the customer to review an expired payment before another one.
	order.CanStartNewCheckout = !livePending(order, s.now())
	return order, nil
}

type CheckoutOptions struct{ Origin, ReplaceOrderID string }

func livePending(order Order, now time.Time) bool {
	if order.Status != "creating" && order.Status != "pending" {
		return false
	}
	if order.ExpiresAt != nil {
		return order.ExpiresAt.After(now)
	}
	return order.CreatedAt.Add(15 * time.Minute).After(now)
}

// openCheckout is livePending for a query: the customer may still be on the
// order's payment page. $2 is the current time.
const openCheckout = `COALESCE(checkout_expires_at, created_at + INTERVAL '15 minutes') > $2`

type rowQuerier interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Lock the account's billing row before creating a checkout or changing expiry
// so all payment sources serialize their effects on the same subscription.
func lockSubscription(ctx context.Context, tx pgx.Tx, accountID string) (*time.Time, error) {
	if _, err := tx.Exec(ctx, `INSERT INTO web_pro_subscriptions(account_id) VALUES($1::uuid) ON CONFLICT DO NOTHING`, accountID); err != nil {
		return nil, err
	}
	var until *time.Time
	err := tx.QueryRow(ctx, `SELECT valid_until FROM web_pro_subscriptions WHERE account_id=$1::uuid FOR UPDATE`, accountID).Scan(&until)
	return until, err
}

func renewalExpiry(now time.Time, until *time.Time, months int) time.Time {
	if until != nil && until.After(now) {
		now = *until
	}
	return addMonths(now, months)
}

// pendingOrder is the payment the customer still has to settle. A newer order
// is only created after the customer has set the earlier one aside, so older
// unpaid orders hold nothing up. A late payment for one is still honoured.
func (s *Service) pendingOrder(ctx context.Context, q rowQuerier, accountID string) (Order, error) {
	return scanOrder(q.QueryRow(ctx, `SELECT `+orderColumns+` FROM (
		SELECT * FROM web_pro_orders WHERE account_id=$1::uuid ORDER BY created_at DESC,id DESC LIMIT 1
	) newest WHERE status IN ('creating','pending')`, accountID))
}

// payingNow reports whether the customer may have this order's payment page
// open for the plan they are asking for again. Another period is a deliberate
// change of mind, and a session the provider never confirmed has no page.
func payingNow(pending Order, plan Plan, now time.Time) bool {
	return livePending(pending, now) &&
		(pending.Status == "creating" || (pending.CheckoutURL != nil && pending.PlanID == plan.ID))
}

func (s *Service) reserveCheckout(ctx context.Context, accountID, requestID, origin, replaces string, plan Plan) (Order, bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Order{}, false, err
	}
	defer tx.Rollback(ctx)
	if _, err = lockSubscription(ctx, tx, accountID); err != nil {
		return Order{}, false, err
	}
	existing, err := scanOrder(tx.QueryRow(ctx, `SELECT `+orderColumns+` FROM web_pro_orders WHERE account_id=$1::uuid AND request_id=$2::uuid`, accountID, requestID))
	if err == nil {
		return existing, false, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return Order{}, false, err
	}
	var storeActive bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM kaata_store_customers
		WHERE account_id=$1::uuid AND (valid_until>$2 OR checkout_until>$2))`, accountID, s.now()).Scan(&storeActive); err != nil {
		return Order{}, false, err
	}
	if storeActive {
		return Order{}, false, ErrConflict
	}
	pending, err := s.pendingOrder(ctx, tx, accountID)
	if err == nil {
		if replaces != pending.ID || payingNow(pending, plan, s.now()) {
			return pending, false, ErrPending
		}
	} else if !errors.Is(err, ErrNotFound) {
		return Order{}, false, err
	} else if replaces != "" {
		return Order{}, false, ErrConflict
	}
	id := uuid.NewString()
	_, err = tx.Exec(ctx, `INSERT INTO web_pro_orders(id,account_id,request_id,plan_id,amount_minor,currency,duration_months,item_name,return_origin,status,created_at,updated_at)
	VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,'creating',$10,$10)`, id, accountID, requestID, plan.ID, plan.AmountMinor, plan.Currency, plan.DurationMonths, itemName(plan.ID), origin, s.now())
	if err != nil {
		return Order{}, false, err
	}
	order, err := scanOrder(tx.QueryRow(ctx, `SELECT `+orderColumns+` FROM web_pro_orders WHERE id=$1::uuid`, id))
	if err != nil {
		return Order{}, false, err
	}
	if err = tx.Commit(ctx); err != nil {
		return Order{}, false, err
	}
	return order, true, nil
}

func (s *Service) Checkout(ctx context.Context, accountID, planID, requestID string, options ...CheckoutOptions) (Order, error) {
	plan, ok := planByID(planID)
	if !ok {
		return Order{}, ErrInvalid
	}
	if _, err := uuid.Parse(requestID); err != nil {
		return Order{}, ErrInvalid
	}
	if !checkoutReady(s.cfg) {
		return Order{}, ErrUnavailable
	}
	option := CheckoutOptions{}
	if len(options) > 0 {
		option = options[0]
	}
	if option.ReplaceOrderID != "" {
		if _, err := uuid.Parse(option.ReplaceOrderID); err != nil {
			return Order{}, ErrInvalid
		}
	}
	origin := option.Origin
	origin, ok = allowedReturnOrigin(s.cfg, origin)
	if !ok {
		return Order{}, ErrInvalid
	}
	order, created, err := s.reserveCheckout(ctx, accountID, requestID, origin, option.ReplaceOrderID, plan)
	if err != nil {
		return order, err
	}
	if order.PlanID != planID || order.returnOrigin != origin {
		return order, ErrConflict
	}
	if !created {
		if order.Status == "paid" || order.Status == "failed" || (order.ExpiresAt != nil && !order.ExpiresAt.After(s.now())) {
			return order, ErrConflict
		}
		if order.CheckoutURL != nil && validCheckoutURL(*order.CheckoutURL, s.cfg.CheckoutHosts) {
			return order, nil
		}
		return order, ErrPending
	}
	returnURL := order.returnOrigin + "/app/subscription?order=" + order.ID
	session, err := s.gateway.Create(ctx, order, returnURL)
	if err != nil {
		// A provider response may be lost after creating its session. Never
		// automatically create a second session for the same request ID.
		updateCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = s.pool.Exec(updateCtx, `UPDATE web_pro_orders SET status='pending',updated_at=NOW() WHERE id=$1::uuid AND status='creating'`, order.ID)
		return order, ErrPending
	}
	// The gateway implementation validates the response. Repeat the URL guard
	// at persistence so an alternate gateway cannot turn checkout into a redirect.
	if !validCheckoutURL(session.URL, s.cfg.CheckoutHosts) || !session.ExpiresAt.After(s.now()) {
		return order, ErrPending
	}
	_, err = s.pool.Exec(ctx, `UPDATE web_pro_orders SET status=CASE WHEN status='paid' THEN status ELSE 'pending' END,provider_session_id=$2,checkout_url=$3,checkout_expires_at=$4,updated_at=NOW() WHERE id=$1::uuid`, order.ID, session.ID, session.URL, session.ExpiresAt)
	if err != nil {
		return order, ErrPending
	}
	return s.GetOrder(ctx, accountID, order.ID)
}

// fulfill takes an already authenticated, independently API-verified delivery.
// Locking the subscription serializes renewals for the same account; the paid
// marker and globally unique transaction ID make replay unable to add time.
func (s *Service) fulfill(ctx context.Context, payment webhookPayment) error {
	var accountID string
	err := s.pool.QueryRow(ctx, `SELECT account_id::text FROM web_pro_orders WHERE id=$1::uuid`, payment.UserID).Scan(&accountID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	until, err := lockSubscription(ctx, tx, accountID)
	if err != nil {
		return err
	}
	order, err := scanOrder(tx.QueryRow(ctx, `SELECT `+orderColumns+` FROM web_pro_orders WHERE id=$1::uuid FOR UPDATE`, payment.UserID))
	if err != nil {
		return err
	}
	if !payment.matches(order) {
		return ErrVerification
	}
	var previousTxn *string
	err = tx.QueryRow(ctx, `SELECT provider_transaction_id FROM web_pro_orders WHERE id=$1::uuid`, order.ID).Scan(&previousTxn)
	if err != nil {
		return err
	}
	if order.Status == "paid" {
		if previousTxn == nil || *previousTxn != payment.TransactionID {
			return ErrVerification
		}
		return tx.Commit(ctx)
	}
	var transactionUsed bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM web_pro_orders WHERE provider_transaction_id=$1)`, payment.TransactionID).Scan(&transactionUsed)
	if err != nil {
		return err
	}
	if transactionUsed {
		return ErrVerification
	}
	// One clock for the payment date and the time it buys, so cancelling an
	// earlier payment can work this one out again.
	now := s.now().UTC().Truncate(time.Microsecond)
	next := renewalExpiry(now, until, order.durationMonths)
	_, err = tx.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=$2,updated_at=NOW() WHERE account_id=$1::uuid`, accountID, next)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE web_pro_orders
		SET status='paid',provider_transaction_id=$2,paid_at=$4,updated_at=NOW(),subscription_expires_at=$3
		WHERE id=$1::uuid`, order.ID, payment.TransactionID, next, now)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
