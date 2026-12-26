package auth

import (
	"log"
	"net/http"
	"slices"

	"github.com/go-chi/chi/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

// HTTP surface of the ways to sign in (docs/kaata-accounts.md §6.15). As on the
// other session routes, a 401 means only that the session ended.

// writeAccountMe answers with the account as its Settings pages show it.
func (h *Handler) writeAccountMe(w http.ResponseWriter, r *http.Request, route string, claims *SessionClaims) {
	me, err := h.svc.AccountMe(r.Context(), claims.AccountID)
	if err != nil {
		writeAccountError(w, route, claims.InstallID, err)
		return
	}
	me.SessionProvider = claims.Provider
	httpx.JSON(w, http.StatusOK, me)
}

// ConfirmStart — POST /v1/account/confirm/start (PROTECTED): mails a code to
// the account's own address, which the answer names masked.
func (h *Handler) ConfirmStart(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	var req struct {
		Lang string `json:"lang"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	email, err := h.svc.ConfirmStart(r.Context(), claims, req.Lang)
	if err != nil {
		writeAccountError(w, "account/confirm/start", claims.InstallID, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"status": "sent", "resend_after_s": 60, "email": email})
}

// Confirm — POST /v1/account/confirm (PROTECTED): the password, a mailed code or,
// with two-step verification, its code opens the changes that need it.
func (h *Handler) Confirm(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	var req struct {
		Password string `json:"password"`
		Code     string `json:"code"`
		MFACode  string `json:"mfa_code"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	if err := h.svc.Confirm(r.Context(), claims, req.Password, req.Code, req.MFACode); err != nil {
		writeAccountError(w, "account/confirm", claims.InstallID, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// identityProvider reads {provider}: only Google and Apple are connected and
// disconnected here, the password has its own endpoints.
func identityProvider(w http.ResponseWriter, r *http.Request) (string, bool) {
	provider := chi.URLParam(r, "provider")
	if provider != ProviderGoogle && provider != ProviderApple {
		httpx.Error(w, http.StatusNotFound, "unknown sign-in method")
		return "", false
	}
	return provider, true
}

// ConnectIdentity — POST /v1/account/identities/{provider} (PROTECTED): the
// Google or Apple account of the token opens this account from now on.
func (h *Handler) ConnectIdentity(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	provider, ok := identityProvider(w, r)
	if !ok {
		return
	}
	var req struct {
		Token    string `json:"token"`
		Nonce    string `json:"nonce"`
		Platform string `json:"platform"`
		Lang     string `json:"lang"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	route := "account/identities/" + provider
	verify := h.svc.verifyGoogleToken
	if provider == ProviderApple {
		verify = h.svc.verifyAppleToken
	}
	proof, err := verify(r.Context(), req.Token, req.Platform, req.Nonce)
	if err != nil {
		log.Printf("%s failed for install %s: %s", route, claims.InstallID, logAddress.ReplaceAllString(err.Error(), "<address>"))
		if isServerSideFailure(err) {
			httpx.ErrorCode(w, http.StatusServiceUnavailable, "unavailable", "this is temporarily unavailable; try again")
			return
		}
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_token", "sign in to the provider again")
		return
	}
	other, ended, err := h.svc.connectIdentity(r.Context(), claims, proof, req.Lang)
	if err != nil {
		writeAccountError(w, route, claims.InstallID, err)
		return
	}
	if len(ended) > 0 {
		h.sessionsEnded(other, func(id string) bool { return slices.Contains(ended, id) })
	}
	h.writeAccountMe(w, r, route, claims)
}

// DisconnectIdentity — DELETE /v1/account/identities/{provider} (PROTECTED).
// Optional ?lang= for the notice.
func (h *Handler) DisconnectIdentity(w http.ResponseWriter, r *http.Request) {
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	provider, ok := identityProvider(w, r)
	if !ok {
		return
	}
	route := "account/identities/" + provider + "/remove"
	ended, err := h.svc.disconnectIdentity(r.Context(), claims, provider, r.URL.Query().Get("lang"))
	if err != nil {
		writeAccountError(w, route, claims.InstallID, err)
		return
	}
	if len(ended) > 0 {
		h.sessionsEnded(claims.AccountID, func(id string) bool { return slices.Contains(ended, id) })
	}
	h.writeAccountMe(w, r, route, claims)
}
