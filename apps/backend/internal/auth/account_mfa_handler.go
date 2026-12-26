package auth

import (
	"errors"
	"log"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

// HTTP surface of two-step verification (docs/kaata-accounts.md §6.16). The
// secret and the recovery codes are shown once and never kept by a cache.

// MFASetup — POST /v1/account/mfa/setup (PROTECTED): a new secret for the
// authenticator app, and the link that its QR code holds.
func (h *Handler) MFASetup(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	secret, link, err := h.svc.MFASetup(r.Context(), claims)
	if err != nil {
		writeAccountError(w, "account/mfa/setup", claims.InstallID, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, map[string]string{"secret": secret, "link": link})
}

// EnableMFA — POST /v1/account/mfa/enable (PROTECTED): the first code of the new
// secret turns it on and answers with the recovery codes.
func (h *Handler) EnableMFA(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	var req struct {
		Code string `json:"code"`
		Lang string `json:"lang"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	codes, err := h.svc.EnableMFA(r.Context(), claims, req.Code, req.Lang)
	writeRecoveryCodes(w, "account/mfa/enable", claims, codes, err)
}

// NewRecoveryCodes — POST /v1/account/mfa/recovery-codes (PROTECTED).
func (h *Handler) NewRecoveryCodes(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	codes, err := h.svc.NewRecoveryCodes(r.Context(), claims)
	writeRecoveryCodes(w, "account/mfa/recovery-codes", claims, codes, err)
}

func writeRecoveryCodes(w http.ResponseWriter, route string, claims *SessionClaims, codes []string, err error) {
	if err != nil {
		writeAccountError(w, route, claims.InstallID, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, map[string][]string{"recovery_codes": codes})
}

// DisableMFA — DELETE /v1/account/mfa (PROTECTED). Optional ?lang= for the notice.
func (h *Handler) DisableMFA(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	if err := h.svc.DisableMFA(r.Context(), claims, r.URL.Query().Get("lang")); err != nil {
		writeAccountError(w, "account/mfa/remove", claims.InstallID, err)
		return
	}
	h.writeAccountMe(w, r, "account/mfa/remove", claims)
}

// AdminResetMFA — POST /v1/admin/users/{account_id}/mfa/off (admin key).
func (h *Handler) AdminResetMFA(w http.ResponseWriter, r *http.Request) {
	accountID, err := uuid.Parse(chi.URLParam(r, "account_id"))
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "account_id must be a uuid")
		return
	}
	wasOn, err := h.svc.ResetMFA(r.Context(), accountID.String())
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		httpx.Error(w, http.StatusNotFound, "account not found")
	case err != nil:
		log.Printf("admin/mfa/off failed for account %s: %v", accountID, err)
		httpx.Error(w, http.StatusInternalServerError, "could not turn off two-step verification")
	default:
		log.Printf("admin/mfa/off: account %s, was on: %v", accountID, wasOn)
		httpx.JSON(w, http.StatusOK, map[string]bool{"was_on": wasOn})
	}
}
