package webpro

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/httpx"
)

// AdminStatus and AdminRecordPayment are mounted only in the operator group.
func (h *Handler) AdminStatus(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	id, err := uuid.Parse(chi.URLParam(r, "account_id"))
	if err != nil || id == uuid.Nil {
		writeAdminProError(w, ErrInvalid)
		return
	}
	status, err := h.svc.AdminSubscription(r.Context(), id.String())
	if err != nil {
		writeAdminProError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, status)
}

func (h *Handler) AdminRecordPayment(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	id, err := uuid.Parse(chi.URLParam(r, "account_id"))
	if err != nil || id == uuid.Nil {
		writeAdminProError(w, ErrInvalid)
		return
	}
	var input struct {
		ManualPaymentInput
		ActivationGrantID json.RawMessage `json:"activation_grant_id"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		writeAdminProError(w, ErrInvalid)
		return
	}
	grantID, err := parseActivationGrantID(input.ActivationGrantID)
	if err != nil {
		writeAdminProError(w, err)
		return
	}
	payment, err := h.svc.recordManualPayment(r.Context(), id.String(), input.ManualPaymentInput, grantID)
	if err != nil {
		writeAdminProError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, payment)
}

// Only omission requests a fresh term. A malformed selection, including
// explicit null, must not silently start a new period on the payment date.
func parseActivationGrantID(raw json.RawMessage) (*string, error) {
	var grantID *string
	if raw != nil && (json.Unmarshal(raw, &grantID) != nil || grantID == nil) {
		return nil, ErrInvalid
	}
	return grantID, nil
}

func writeAdminProError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrInvalid):
		httpx.ErrorCode(w, http.StatusBadRequest, "manual_payment_invalid", "Check the account, plan, activation, payment method and reference.")
	case errors.Is(err, ErrNotFound):
		httpx.ErrorCode(w, http.StatusNotFound, "account_not_found", "This account is unavailable.")
	case errors.Is(err, ErrConflict):
		httpx.ErrorCode(w, http.StatusConflict, "manual_payment_conflict", "The payment reference is already in use or the selected activation is unavailable. Refresh the account and check the payment.")
	default:
		httpx.ErrorCode(w, http.StatusServiceUnavailable, "manual_payment_unavailable", "Kaata Gold could not confirm the request. Use the same reference when retrying a payment.")
	}
}
