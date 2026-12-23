package webpro

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/httpx"
)

// Keep the public handoff separate from Order, including any fields added to
// the authenticated order response in the future.
type mobileCheckout struct {
	CheckoutURL string `json:"checkout_url"`
	AmountMinor int64  `json:"amount_minor"`
	Currency    string `json:"currency"`
	PlanID      string `json:"plan_id"`
	OrderID     string `json:"order_id"`
}

// Accept exactly two distinct string fields. Never take a destination, plan,
// price or account identifier from the browser.
func readMobileHandoff(body io.Reader) (string, string, bool) {
	d := json.NewDecoder(body)
	if tok, err := d.Token(); err != nil || tok != json.Delim('{') {
		return "", "", false
	}
	var orderID, proof string
	for i := 0; i < 2; i++ {
		key, err := d.Token()
		if err != nil {
			return "", "", false
		}
		switch key {
		case "order_id":
			if d.Decode(&orderID) != nil {
				return "", "", false
			}
		case "proof":
			if d.Decode(&proof) != nil {
				return "", "", false
			}
		default:
			return "", "", false
		}
	}
	if tok, err := d.Token(); err != nil || tok != json.Delim('}') || d.Decode(new(any)) != io.EOF {
		return "", "", false
	}
	id, err := uuid.Parse(orderID)
	if err != nil || id.String() != orderID || len(proof) != sha256.Size*2 {
		return "", "", false
	}
	return orderID, proof, true
}

func verifyMobileHandoff(order Order, proof string, hosts []string, now time.Time) (mobileCheckout, bool) {
	plan, ok := planByID(order.PlanID)
	if !ok || order.Currency != "AFN" || order.Currency != plan.Currency ||
		order.AmountMinor != plan.AmountMinor || order.durationMonths != plan.DurationMonths ||
		order.Status != "pending" || order.ExpiresAt == nil || !livePending(order, now) ||
		order.sessionID == nil || *order.sessionID == "" ||
		order.CheckoutURL == nil || !validCheckoutURL(*order.CheckoutURL, hosts) {
		return mobileCheckout{}, false
	}
	// The exact signed session URL is the secret. Do not parse and re-encode it
	// for hashing, or log the resulting short-lived bearer proof.
	sum := sha256.Sum256([]byte("kaata.pro.handoff.v1\n" + order.ID + "\n" + *order.CheckoutURL))
	if subtle.ConstantTimeCompare([]byte(hex.EncodeToString(sum[:])), []byte(proof)) != 1 {
		return mobileCheckout{}, false
	}
	return mobileCheckout{
		CheckoutURL: *order.CheckoutURL, AmountMinor: order.AmountMinor,
		Currency: order.Currency, PlanID: order.PlanID, OrderID: order.ID,
	}, true
}

// MobileCheckout is the retired browser entry point for a provider payment.
// Existing payments are still reconciled through authenticated status and the webhook.
func (h *Handler) MobileCheckout(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	s := h.svc
	if !s.cfg.allowHostedCheckout {
		writeError(w, ErrInvoiceRequired, "")
		return
	}
	id, proof, ok := readMobileHandoff(http.MaxBytesReader(w, r.Body, 1024))
	if ok && checkoutReady(s.cfg) {
		order, err := scanOrder(s.pool.QueryRow(r.Context(), `SELECT `+orderColumns+`
			FROM web_pro_orders WHERE id=$1::uuid AND status='pending' AND checkout_expires_at>$2`, id, s.now()))
		if err == nil {
			if result, valid := verifyMobileHandoff(order, proof, s.cfg.CheckoutHosts, s.now()); valid {
				httpx.JSON(w, http.StatusOK, result)
				return
			}
		}
	}
	httpx.ErrorCode(w, http.StatusNotFound, "mobile_checkout_unavailable", "This checkout is unavailable.")
}
