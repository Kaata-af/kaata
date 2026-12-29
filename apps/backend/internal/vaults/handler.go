package vaults

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

type createRequest struct {
	VaultID     string `json:"vault_id"`
	Name        string `json:"name"`
	Currency    string `json:"currency,omitempty"`
	CreatedAtMS int64  `json:"created_at_ms,omitempty"`
	// VaultTrustAnchorPubkey — Phase 7 local-CA mesh trust anchor.
	//
	// base64-encoded 32-byte Ed25519 public key (44 chars). Optional;
	// omit to keep the vault server-anchored (Phase 5 behavior). When
	// present, the handler decodes and validates length=32 before
	// forwarding to the service. Phase 7 mobile clients send this
	// unconditionally; older clients omit it (back-compat path).
	VaultTrustAnchorPubkey string `json:"vault_trust_anchor_pubkey,omitempty"`
}

// Create — POST /v1/vaults (PROTECTED).
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if _, err := uuid.Parse(req.VaultID); err != nil {
		httpx.Error(w, http.StatusBadRequest, "vault_id must be a uuid")
		return
	}
	if req.Name == "" {
		httpx.Error(w, http.StatusBadRequest, "name is required")
		return
	}

	// Phase 7: decode the optional vault_trust_anchor_pubkey field. nil
	// means "server-anchored" (Phase 5 back-compat). A non-empty value
	// must decode to exactly 32 bytes (Ed25519 pubkey). We accept either
	// standard or URL-safe base64 because the mobile pair-QR encoder uses
	// the URL-safe form while POST /v1/vaults uses the standard form.
	var trustAnchorBytes []byte
	if req.VaultTrustAnchorPubkey != "" {
		decoded, derr := base64.StdEncoding.DecodeString(req.VaultTrustAnchorPubkey)
		if derr != nil {
			decoded, derr = base64.RawURLEncoding.DecodeString(req.VaultTrustAnchorPubkey)
		}
		if derr != nil || len(decoded) != 32 {
			httpx.Error(w, http.StatusBadRequest,
				"vault_trust_anchor_pubkey must be base64-encoded 32-byte Ed25519 pubkey")
			return
		}
		trustAnchorBytes = decoded
	}

	res, err := h.svc.Create(r.Context(), CreateInput{
		AccountID:              claims.AccountID,
		VaultID:                req.VaultID,
		Name:                   req.Name,
		Currency:               req.Currency,
		CreatedAtMS:            req.CreatedAtMS,
		VaultTrustAnchorPubkey: trustAnchorBytes,
	})
	if err != nil {
		if errors.Is(err, ErrVaultCollision) {
			httpx.Error(w, http.StatusConflict, err.Error())
			return
		}
		httpx.Error(w, http.StatusInternalServerError, "vault registration failed")
		return
	}
	httpx.JSON(w, http.StatusCreated, res)
}

// ---------------------------------------------------------------------------
// Phase 4 routes
// ---------------------------------------------------------------------------

// writeServiceError maps a service error to (status, error_code, message) and
// writes a structured response. Handlers call this instead of mapServiceError +
// httpx.Error so every error carries a stable error_code for the client.
func writeServiceError(w http.ResponseWriter, err error) {
	status, code, msg := mapServiceError(err)
	httpx.ErrorCode(w, status, code, msg)
}

// mapServiceError returns (HTTP status, stable error_code, human message).
// error_code is the client's branch key — keep it stable even if messages change.
func mapServiceError(err error) (int, string, string) {
	switch {
	case errors.Is(err, ErrInvitationEnded):
		return http.StatusNotFound, "invite_ended", err.Error()
	case errors.Is(err, ErrInvitationAccepted):
		return http.StatusConflict, "invite_already_accepted", err.Error()
	case errors.Is(err, ErrNotSharedCustomer):
		return http.StatusNotFound, "not_shared_customer", err.Error()
	case errors.Is(err, ErrInviteRecipientUnavailable):
		return http.StatusNotFound, "recipient_unavailable", err.Error()
	case errors.Is(err, ErrInviteAlreadyMember):
		return http.StatusConflict, "already_member", err.Error()
	case errors.Is(err, ErrMemberReadmissionRequired):
		return http.StatusConflict, "member_readmission_required", err.Error()
	case errors.Is(err, ErrReadmissionDeviceUnavailable):
		return http.StatusConflict, "readmission_device_unavailable", err.Error()
	case errors.Is(err, ErrInviteRoleConflict):
		return http.StatusConflict, "invite_role_conflict", err.Error()
	case errors.Is(err, ErrInvalidInviteAccount):
		return http.StatusBadRequest, "invalid_account_id", err.Error()
	case errors.Is(err, ErrInviteSelf):
		return http.StatusBadRequest, "self_invite", err.Error()
	case errors.Is(err, ErrInvalidOwnershipAuthorization):
		return http.StatusBadRequest, "invalid_ownership_authorization", err.Error()
	case errors.Is(err, ErrInvalidAdminAuthorization):
		return http.StatusBadRequest, "invalid_admin_authorization", err.Error()
	case errors.Is(err, ErrAdminInviteUpgradeRequired):
		return http.StatusUpgradeRequired, "admin_invite_upgrade_required", err.Error()
	case errors.Is(err, ErrOwnershipSigningUnavailable):
		return http.StatusServiceUnavailable, "ownership_signing_unavailable", err.Error()
	case errors.Is(err, ErrNotFound):
		return http.StatusNotFound, "vault_not_found", "vault not found"
	case errors.Is(err, ErrNotMember):
		return http.StatusForbidden, "not_member", "not a member of this vault"
	case errors.Is(err, ErrNotOwner):
		return http.StatusForbidden, "owner_only", "owner role required"
	case errors.Is(err, ErrLastOwner):
		return http.StatusConflict, "last_owner", err.Error()
	case errors.Is(err, ErrTargetNotMember):
		return http.StatusNotFound, "target_not_member", "target account is not a member of this vault"
	case errors.Is(err, ErrAlreadyArchived):
		return http.StatusConflict, "already_archived", "vault is already archived"
	case errors.Is(err, ErrNotArchived):
		return http.StatusConflict, "not_archived", "vault is not archived"
	case errors.Is(err, ErrVaultPurged):
		// 410 Gone is the semantically precise code: the resource
		// existed, was deleted, and is never coming back.
		return http.StatusGone, "vault_purged", err.Error()
	case errors.Is(err, ErrInvalidRole):
		return http.StatusBadRequest, "invalid_role", err.Error()
	case errors.Is(err, ErrInvalidDemote):
		return http.StatusBadRequest, "invalid_demote", err.Error()
	case errors.Is(err, ErrInvalidEmail):
		return http.StatusBadRequest, "invalid_email", err.Error()
	case errors.Is(err, ErrSelfTransfer):
		return http.StatusBadRequest, "self_transfer", err.Error()
	case errors.Is(err, ErrInvitePending):
		return http.StatusConflict, "invite_pending", err.Error()
	case errors.Is(err, ErrTooManyPendingInvites):
		return http.StatusTooManyRequests, "too_many_invites", err.Error()
	case errors.Is(err, ErrInviteNotFound):
		return http.StatusNotFound, "invite_not_found", err.Error()
	case errors.Is(err, ErrInviteEmailMismatch):
		// SECURITY: collapsed to the SAME response (status, code, message) as
		// ErrInviteNotFound so an attacker holding a stolen-but-stale token
		// cannot use the email-mismatch arm to confirm the token is real. The
		// signed-in caller whose email does not match sees the same shape as a
		// revoked/expired token. (Pending-invites list shows the real binding.)
		return http.StatusNotFound, "invite_not_found", "invite not found"
	case errors.Is(err, ErrInviteAutoRevoked):
		return http.StatusTooManyRequests, "rate_limited", err.Error()
	case errors.Is(err, ErrInviteRateLimited):
		return http.StatusTooManyRequests, "rate_limited", err.Error()
	default:
		return http.StatusInternalServerError, "internal_error", "internal error"
	}
}

func claimsOrUnauthorized(w http.ResponseWriter, r *http.Request) *auth.SessionClaims {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return nil
	}
	return claims
}

func vaultIDFromURL(w http.ResponseWriter, r *http.Request) string {
	id := chi.URLParam(r, "vault_id")
	if _, err := uuid.Parse(id); err != nil {
		httpx.Error(w, http.StatusBadRequest, "vault_id must be a uuid")
		return ""
	}
	return id
}

func accountIDFromURL(w http.ResponseWriter, r *http.Request) string {
	id := chi.URLParam(r, "account_id")
	if _, err := uuid.Parse(id); err != nil {
		httpx.Error(w, http.StatusBadRequest, "account_id must be a uuid")
		return ""
	}
	return id
}

// List — GET /v1/vaults
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaults, err := h.svc.list(r.Context(), claims.AccountID, claims.InstallID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "failed to list vaults")
		return
	}
	// Leave the old cache's labels intact until the client can rebuild.
	compatible := r.Header.Get("X-Kaata-Rial-Toman") == "1"
	if compatible && r.Header.Get("X-Kaata-Rial-Phone") != "2" {
		for _, v := range vaults {
			if v.RialVersion != 0 {
				if err := h.svc.pool.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM installs WHERE install_id=$1 AND account_id=$2 AND platform='web')", claims.InstallID, claims.AccountID).Scan(&compatible); err != nil {
					httpx.Error(w, 503, "could not verify device")
					return
				}
				break
			}
		}
	}
	if !compatible {
		for i := range vaults {
			if vaults[i].RialVersion != 0 {
				vaults[i].Currency = vaults[i].LegacyCurrency
				vaults[i].DefaultEntryCurrency = vaults[i].LegacyCurrency
			}
		}
	}
	// A listing must not re-enable old cached books after the inventory or
	// transaction endpoint has refused an incompatible client. Membership
	// itself and the customer ledger are unaffected.
	if !httpx.KnowsInventorySizes(r) {
		for i := range vaults {
			if vaults[i].hasInventorySizes {
				vaults[i].CanAccessTransactions = false
				vaults[i].InventoryAccess = "hidden"
			}
		}
	}
	var lastWeb *string
	for i := range vaults {
		if vaults[i].lastWeb {
			lastWeb = &vaults[i].VaultID
			break
		}
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"vaults": vaults, "last_web_vault_id": lastWeb})
}

type updateRequest struct {
	Name     *string `json:"name,omitempty"`
	Currency *string `json:"currency,omitempty"`
}

// Update — PATCH /v1/vaults/:vault_id
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req updateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if req.Currency != nil && r.Header.Get("X-Kaata-Currencies") != "1" {
		httpx.ErrorCode(w, http.StatusUpgradeRequired, "currency_upgrade_required",
			"Update Kaata before changing currency. Existing tally denominations are kept separately.")
		return
	}

	res, err := h.svc.Update(r.Context(), UpdateInput{
		AccountID: claims.AccountID,
		VaultID:   vaultID,
		Name:      req.Name,
		Currency:  req.Currency,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, res)
}

// Archive — POST /v1/vaults/:vault_id/archive
func (h *Handler) Archive(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}
	res, err := h.svc.Archive(r.Context(), vaultID, claims.AccountID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	if res.Status == "pending" {
		httpx.JSON(w, http.StatusAccepted, res)
		return
	}
	httpx.JSON(w, http.StatusOK, res)
}

// Unarchive — POST /v1/vaults/:vault_id/unarchive
//
// Owner-only. Lifts a soft-delete within the 30-day grace window.
// Returns 200 with the new vault_epoch, 410 Gone if the vault has been
// purged, 409 if it is not currently archived.
func (h *Handler) Unarchive(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}
	epoch, err := h.svc.Unarchive(r.Context(), vaultID, claims.AccountID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"vault_id": vaultID, "vault_epoch": epoch,
	})
}

// Leave — POST /v1/vaults/:vault_id/leave
func (h *Handler) Leave(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}
	epoch, err := h.svc.Leave(r.Context(), vaultID, claims.AccountID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"vault_id": vaultID, "vault_epoch": epoch,
	})
}

type transferRequest struct {
	ToAccountID  string `json:"to_account_id"`
	DemoteSelfTo string `json:"demote_self_to"`
}

// TransferOwnership — POST /v1/vaults/:vault_id/transfer-ownership
func (h *Handler) TransferOwnership(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req transferRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if _, err := uuid.Parse(req.ToAccountID); err != nil {
		httpx.Error(w, http.StatusBadRequest, "to_account_id must be a uuid")
		return
	}

	epoch, err := h.svc.TransferOwnership(r.Context(), TransferInput{
		AccountID:    claims.AccountID,
		VaultID:      vaultID,
		ToAccountID:  req.ToAccountID,
		DemoteSelfTo: req.DemoteSelfTo,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"vault_id": vaultID, "vault_epoch": epoch})
}

type setRoleRequest struct {
	Role string `json:"role"`
}

// SetMemberRole — POST /v1/vaults/:vault_id/members/:account_id/role
func (h *Handler) SetMemberRole(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}
	targetID := accountIDFromURL(w, r)
	if targetID == "" {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req setRoleRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}

	epoch, err := h.svc.SetMemberRole(r.Context(), vaultID, claims.AccountID, targetID, req.Role)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"vault_id": vaultID, "account_id": targetID, "role": req.Role, "vault_epoch": epoch,
	})
}

type revokeRequest struct {
	Reason string `json:"reason,omitempty"`
}

// RevokeMember — POST /v1/vaults/:vault_id/members/:account_id/revoke
func (h *Handler) RevokeMember(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}
	targetID := accountIDFromURL(w, r)
	if targetID == "" {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req revokeRequest
	if r.ContentLength > 0 {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid json body")
			return
		}
	}

	epoch, err := h.svc.RevokeMember(r.Context(), RevokeInput{
		VaultID: vaultID, CallerID: claims.AccountID,
		TargetID: targetID, RevokedReason: req.Reason,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"vault_id": vaultID, "account_id": targetID, "vault_epoch": epoch,
	})
}

// AuditLog — GET /v1/vaults/:vault_id/audit-log
func (h *Handler) AuditLog(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}

	var sinceID int64
	if raw := r.URL.Query().Get("since_id"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 0 {
			httpx.Error(w, http.StatusBadRequest, "since_id must be a non-negative integer")
			return
		}
		sinceID = n
	}
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			httpx.Error(w, http.StatusBadRequest, "limit must be a positive integer")
			return
		}
		limit = n
	}

	page, err := h.svc.AuditLog(r.Context(), vaultID, claims.AccountID, sinceID, limit)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, page)
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

type createInviteRequest struct {
	Email string `json:"email"`
	Role  string `json:"role"`
}

type createInviteResponse struct {
	InviteURL   string `json:"invite_url"`
	InviteEmail string `json:"invite_email"`
	ExpiresAt   string `json:"expires_at"`
}

// CreateInvite — POST /v1/vaults/{vault_id}/invites
func (h *Handler) CreateInvite(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vaultID := vaultIDFromURL(w, r)
	if vaultID == "" {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req createInviteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}

	res, err := h.svc.CreateInvite(r.Context(), CreateInviteInput{
		CustomRoleID: chi.URLParam(r, "role_id"),
		VaultID:      vaultID, InviterAccID: claims.AccountID,
		Email: req.Email, Role: req.Role,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusCreated, createInviteResponse{
		InviteURL:   res.InviteURL,
		InviteEmail: res.InviteEmail,
		ExpiresAt:   res.ExpiresAt.UTC().Format(time.RFC3339),
	})
}

type acceptInviteRequest struct {
	Token              string `json:"token"`
	InstallID          string `json:"install_id"`
	MemberReadmission  bool   `json:"member_readmission"`
	AdminInviteVersion int    `json:"admin_invite_version"`
}

// AcceptInvite — POST /v1/vaults/invites/accept
func (h *Handler) AcceptInvite(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req acceptInviteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if req.Token == "" {
		httpx.Error(w, http.StatusBadRequest, "token is required")
		return
	}
	if _, direct := accountInviteSelector(req.Token); direct {
		if req.InstallID != "" && req.InstallID != claims.InstallID {
			httpx.Error(w, http.StatusBadRequest, "install_id must match the current session")
			return
		}
		req.InstallID = claims.InstallID
	}

	res, err := h.svc.AcceptInvite(r.Context(), AcceptInviteInput{
		Token: req.Token, AccountID: claims.AccountID, InstallID: req.InstallID, MemberReadmission: req.MemberReadmission, AdminInviteVersion: req.AdminInviteVersion,
	})
	if err != nil {
		// NB: no Retry-After header on ErrInviteRateLimited. The soft-cap
		// is cumulative on the token (not a rolling window) so we cannot
		// promise a moment at which retry will succeed — the inviter must
		// re-issue the invite. Pre-fix this returned "Retry-After: 3600",
		// which was a lie and encouraged clients to spin pointlessly.
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, res)
}

// Secret link/email tokens are omitted; direct invitations carry only their
// account-bound, nonsecret selector. They never reveal the inviter's raw email.
type pendingInviteRow struct {
	InviteID     string `json:"invite_id,omitempty"`
	InviteToken  string `json:"invite_token,omitempty"`
	VaultID      string `json:"vault_id"`
	VaultName    string `json:"vault_name"`
	InviterEmail string `json:"inviter_email"`
	InviterName  string `json:"inviter_name"`
	Role         string `json:"role"`
	InvitedAt    string `json:"invited_at"`
	ExpiresAt    string `json:"expires_at"`
}

// PendingInvites — GET /v1/vaults/invites/pending
func (h *Handler) PendingInvites(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	invites, err := h.svc.ListPendingInvites(r.Context(), claims.AccountID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "list pending invites failed")
		return
	}
	out := make([]pendingInviteRow, 0, len(invites))
	// Older clients mirror every row into a legacy cache keyed only by vault.
	// Account requests must be explicitly requested so their role/identity
	// cannot overwrite an unrelated email/link invitation in that cache.
	includeAccountInvites := r.URL.Query().Get("include_account_invites") == "1"
	for _, p := range invites {
		if p.InviteID != "" && !includeAccountInvites {
			continue
		}
		out = append(out, pendingInviteRow{
			InviteID:     p.InviteID,
			InviteToken:  p.InviteToken,
			VaultID:      p.VaultID,
			VaultName:    p.VaultName,
			InviterEmail: p.InviterEmail,
			InviterName:  p.InviterName,
			Role:         p.Role,
			InvitedAt:    p.InvitedAt.UTC().Format(time.RFC3339),
			ExpiresAt:    p.ExpiresAt.UTC().Format(time.RFC3339),
		})
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"pending": out})
}

// InviteInfo — GET /v1/vaults/invites/:token/info (PUBLIC)
func (h *Handler) InviteInfo(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	res, err := h.svc.InviteInfo(r.Context(), token)
	if err != nil {
		if errors.Is(err, ErrInviteNotFound) {
			httpx.Error(w, http.StatusNotFound, "invite not found")
			return
		}
		httpx.Error(w, http.StatusInternalServerError, "invite lookup failed")
		return
	}
	httpx.JSON(w, http.StatusOK, res)
}
