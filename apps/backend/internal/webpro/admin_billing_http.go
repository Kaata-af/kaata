package webpro

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/httpx"
)

func (h *Handler) AdminBillingIndex(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	index, err := h.svc.AdminBillingIndex(r.Context())
	writeAdminBilling(w, index, err)
}

func (h *Handler) AdminListInvoices(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	offset, err := billingOffset(r)
	if err != nil {
		writeAdminBillingError(w, err)
		return
	}
	page, err := h.svc.ListInvoices(r.Context(), chi.URLParam(r, "account_id"), offset)
	writeAdminBilling(w, page, err)
}

func (h *Handler) AdminListBillingPayments(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	offset, err := billingOffset(r)
	if err != nil {
		writeAdminBillingError(w, err)
		return
	}
	page, err := h.svc.ListBillingPayments(r.Context(), chi.URLParam(r, "account_id"), offset, r.URL.Query().Get("cancelled") == "1")
	writeAdminBilling(w, page, err)
}

func (h *Handler) AdminCancelPayment(w http.ResponseWriter, r *http.Request) {
	var input CancelPaymentInput
	if !readAdminBilling(w, r, &input) {
		return
	}
	change, err := h.svc.CancelPayment(r.Context(), chi.URLParam(r, "account_id"), input)
	writeAdminBilling(w, change, err)
}

func (h *Handler) AdminRestorePayment(w http.ResponseWriter, r *http.Request) {
	var input RestorePaymentInput
	if !readAdminBilling(w, r, &input) {
		return
	}
	change, err := h.svc.RestorePayment(r.Context(), chi.URLParam(r, "account_id"), input)
	writeAdminBilling(w, change, err)
}

func (h *Handler) AdminDismissCheckouts(w http.ResponseWriter, r *http.Request) {
	if !readAdminBilling(w, r, &struct{}{}) {
		return
	}
	dismissed, err := h.svc.DismissCheckouts(r.Context(), chi.URLParam(r, "account_id"))
	writeAdminBilling(w, dismissed, err)
}

func (h *Handler) AdminIssueInvoice(w http.ResponseWriter, r *http.Request) {
	var input IssueInvoiceInput
	if !readAdminBilling(w, r, &input) {
		return
	}
	invoice, err := h.svc.IssueInvoice(r.Context(), chi.URLParam(r, "account_id"), input)
	writeAdminBilling(w, invoice, err)
}

func (h *Handler) AdminPayInvoice(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Method            string          `json:"method"`
		Reference         json.RawMessage `json:"reference"`
		ActivationGrantID json.RawMessage `json:"activation_grant_id"`
	}
	if !readAdminBilling(w, r, &input) {
		return
	}
	reference, referenceErr := optionalPaymentString(input.Reference)
	grantID, grantErr := optionalPaymentString(input.ActivationGrantID)
	if referenceErr != nil || grantErr != nil {
		writeAdminBillingError(w, ErrInvalid)
		return
	}
	details := ManualPaymentDetails{Method: input.Method, ActivationGrantID: grantID}
	if reference != nil {
		details.Reference = *reference
	}
	invoice, err := h.svc.PayInvoice(r.Context(), chi.URLParam(r, "account_id"), chi.URLParam(r, "invoice_id"), details)
	writeAdminBilling(w, invoice, err)
}

func (h *Handler) AdminApplyInvoicePayment(w http.ResponseWriter, r *http.Request) {
	var input BillingPaymentInput
	if !readAdminBilling(w, r, &input) {
		return
	}
	invoice, err := h.svc.ApplyInvoicePayment(r.Context(), chi.URLParam(r, "account_id"), chi.URLParam(r, "invoice_id"), input)
	writeAdminBilling(w, invoice, err)
}

func (h *Handler) AdminVoidInvoice(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Reason string `json:"reason"`
	}
	if !readAdminBilling(w, r, &input) {
		return
	}
	invoice, err := h.svc.VoidInvoice(r.Context(), chi.URLParam(r, "account_id"), chi.URLParam(r, "invoice_id"), input.Reason)
	writeAdminBilling(w, invoice, err)
}

func (h *Handler) AdminIssueReceipt(w http.ResponseWriter, r *http.Request) {
	var input BillingPaymentInput
	if !readAdminBilling(w, r, &input) {
		return
	}
	receipt, err := h.svc.IssueReceipt(r.Context(), chi.URLParam(r, "account_id"), input)
	writeAdminBilling(w, receipt, err)
}

func readAdminBilling(w http.ResponseWriter, r *http.Request, input any) bool {
	privateResponse(w)
	id, err := uuid.Parse(chi.URLParam(r, "account_id"))
	if err != nil || id == uuid.Nil {
		writeAdminBillingError(w, ErrInvalid)
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	if decoder.Decode(input) != nil || decoder.Decode(new(any)) != io.EOF {
		writeAdminBillingError(w, ErrInvalid)
		return false
	}
	return true
}

func billingOffset(r *http.Request) (int, error) {
	values := r.URL.Query()["offset"]
	if len(values) == 0 {
		return 0, nil
	}
	offset, err := strconv.ParseUint(values[0], 10, 31)
	if err != nil || len(values) != 1 {
		return 0, ErrInvalid
	}
	return int(offset), nil
}

func writeAdminBilling(w http.ResponseWriter, value any, err error) {
	if err != nil {
		writeAdminBillingError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, value)
}

func writeAdminBillingError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrInvalid):
		httpx.ErrorCode(w, http.StatusBadRequest, "pro_billing_invalid", "Check the billing details and try again.")
	case errors.Is(err, ErrNotFound):
		httpx.ErrorCode(w, http.StatusNotFound, "pro_billing_not_found", "This account, invoice or confirmed payment is unavailable.")
	case errors.Is(err, ErrConflict):
		httpx.ErrorCode(w, http.StatusConflict, "pro_billing_conflict", "This request conflicts with the current invoice or payment. Refresh and check the records.")
	default:
		httpx.ErrorCode(w, http.StatusServiceUnavailable, "pro_billing_unavailable", "Kaata Gold could not confirm the request. Retry with the same details.")
	}
}
