package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

var errBrowserHandoff = errors.New("browser handoff unavailable")

func browserHandoffDigest(code string) ([]byte, bool) {
	if len(code) != 64 || strings.ToLower(code) != code {
		return nil, false
	}
	raw, err := hex.DecodeString(code)
	if err != nil {
		return nil, false
	}
	digest := sha256.Sum256(raw)
	return digest[:], true
}

type browserHandoffIdentity struct {
	AccountID string `json:"account_id"`
	Label     string `json:"label"`
}

func (s *Service) createBrowserHandoff(ctx context.Context, source *SessionClaims) (string, error) {
	if source == nil || source.ExpiresAt == nil {
		return "", errBrowserHandoff
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err := lockBrowserHandoffSource(ctx, tx, source); err != nil {
		return "", err
	}
	var code [32]byte
	if _, err := rand.Read(code[:]); err != nil {
		return "", err
	}
	digest := sha256.Sum256(code[:])
	_, err = tx.Exec(ctx, `
		INSERT INTO browser_handoffs
			(code_hash, account_id, source_install_id, source_provider, source_provider_sub, source_epoch, expires_at)
		VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, LEAST(clock_timestamp() + INTERVAL '2 minutes', $7::timestamptz))
		ON CONFLICT (source_install_id) DO UPDATE SET
			code_hash=EXCLUDED.code_hash, account_id=EXCLUDED.account_id, source_provider=EXCLUDED.source_provider,
			source_provider_sub=EXCLUDED.source_provider_sub, source_epoch=EXCLUDED.source_epoch, expires_at=EXCLUDED.expires_at
	`, digest[:], source.AccountID, source.InstallID, source.Provider, source.ProviderSub, source.Epoch, source.ExpiresAt.Time)
	if err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	return hex.EncodeToString(code[:]), nil
}

func (s *Service) identifyBrowserHandoff(ctx context.Context, digest []byte) (browserHandoffIdentity, error) {
	var identity browserHandoffIdentity
	var name, number string
	err := s.pool.QueryRow(ctx, `
		SELECT a.id::text, COALESCE(NULLIF(btrim(a.display_name), ''), NULLIF(btrim(a.name), ''),
			NULLIF(btrim(a.username), ''), ''), a.account_number::text
		FROM browser_handoffs h
		JOIN accounts a ON a.id=h.account_id AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
		JOIN installs i ON i.install_id=h.source_install_id AND i.account_id=a.id
			AND i.platform IN ('android','ios') AND i.account_deleted_at IS NULL
		JOIN auth_credentials c ON c.install_id=i.install_id AND c.account_id=a.id
			AND c.provider=h.source_provider AND c.provider_sub=h.source_provider_sub
			AND c.session_epoch=h.source_epoch AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()
		WHERE h.code_hash=$1 AND h.expires_at>clock_timestamp()
	`, digest).Scan(&identity.AccountID, &name, &number)
	if errors.Is(err, pgx.ErrNoRows) {
		return browserHandoffIdentity{}, errBrowserHandoff
	}
	if err != nil {
		return browserHandoffIdentity{}, err
	}
	identity.Label = number[:4] + " " + number[4:]
	display := []rune(sanitizeDisplayName(name))
	if len(display) > 60 {
		display = display[:60]
	}
	if len(display) > 0 {
		identity.Label = string(display) + " · " + identity.Label
	}
	return identity, nil
}

type handoffProfile struct{ email, name, picture string }

func lockBrowserHandoffSource(ctx context.Context, tx pgx.Tx, source *SessionClaims) (handoffProfile, error) {
	platform, err := lockWebSession(ctx, tx, source)
	if err != nil {
		return handoffProfile{}, err
	}
	if platform != "android" && platform != "ios" {
		return handoffProfile{}, errBrowserHandoff
	}
	var profile handoffProfile
	err = tx.QueryRow(ctx, `
		SELECT COALESCE(email,''), COALESCE(name,''), COALESCE(picture_url,'')
		FROM auth_credentials WHERE install_id=$1::uuid AND provider=$2 AND expires_at>clock_timestamp()
	`, source.InstallID, source.Provider).Scan(&profile.email, &profile.name, &profile.picture)
	if errors.Is(err, pgx.ErrNoRows) {
		return handoffProfile{}, errBrowserHandoff
	}
	return profile, err
}

func (s *Service) redeemBrowserHandoff(ctx context.Context, digest []byte, browserID, userAgent string) (GoogleSignInResult, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return GoogleSignInResult{}, err
	}
	defer tx.Rollback(ctx)
	var source SessionClaims
	// Read without locking so this follows the same account, install and
	// credential lock order as minting or signing out on the phone.
	err = tx.QueryRow(ctx, `
		SELECT account_id::text, source_install_id::text, source_provider, source_provider_sub, source_epoch
		FROM browser_handoffs WHERE code_hash=$1 AND expires_at>clock_timestamp()
	`, digest).Scan(&source.AccountID, &source.InstallID, &source.Provider, &source.ProviderSub, &source.Epoch)
	if errors.Is(err, pgx.ErrNoRows) {
		return GoogleSignInResult{}, errBrowserHandoff
	}
	if err != nil {
		return GoogleSignInResult{}, err
	}
	profile, err := lockBrowserHandoffSource(ctx, tx, &source)
	if err != nil {
		return GoogleSignInResult{}, err
	}
	// Consume the code in the same transaction that creates the web session.
	consumed, err := tx.Exec(ctx, `DELETE FROM browser_handoffs WHERE code_hash=$1 AND expires_at>clock_timestamp()`, digest)
	if err != nil {
		return GoogleSignInResult{}, err
	}
	if consumed.RowsAffected() != 1 {
		return GoogleSignInResult{}, errBrowserHandoff
	}
	installID, err := uuid.NewRandom()
	if err != nil {
		return GoogleSignInResult{}, err
	}
	result, acct, err := s.completeSignIn(ctx, tx, signInTail{
		provider:    source.Provider,
		providerSub: source.ProviderSub,
		installID:   installID.String(),
		accountID:   source.AccountID,
		credEmail:   profile.email,
		credName:    profile.name,
		credPicture: profile.picture,
		sw:          SwitchOptions{Platform: "web", BrowserID: browserID, UserAgent: userAgent},
	})
	if err != nil {
		return GoogleSignInResult{}, err
	}
	result.InstallID = installID.String()
	result.User.Name = acct.name
	if source.Provider == ProviderEmail {
		result.User.Email = acct.email
	} else {
		result.User.Sub = source.ProviderSub
		result.User.Email = profile.email
		result.User.PictureURL = profile.picture
	}
	return result, nil
}

func browserHandoffHeaders(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
}

func decodeBrowserHandoffBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	decoder.DisallowUnknownFields()
	return decoder.Decode(dst) == nil && decoder.Decode(new(any)) == io.EOF
}

func writeBrowserHandoffError(w http.ResponseWriter, err error) {
	if writeSignInRefusal(w, err) {
		return
	}
	if errors.Is(err, errBrowserHandoff) || errors.Is(err, ErrSessionRevoked) {
		httpx.ErrorCode(w, http.StatusUnauthorized, "browser_handoff_unavailable", "Open checkout from the app again.")
		return
	}
	httpx.ErrorCode(w, http.StatusServiceUnavailable, "browser_handoff_unavailable", "Browser sign-in is temporarily unavailable.")
}

func (h *Handler) CreateBrowserHandoff(w http.ResponseWriter, r *http.Request) {
	browserHandoffHeaders(w)
	source, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	var body *struct{}
	if !decodeBrowserHandoffBody(w, r, &body) || body == nil {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_request", "An empty object is required.")
		return
	}
	code, err := h.svc.createBrowserHandoff(r.Context(), source)
	if err != nil {
		writeBrowserHandoffError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"code": code})
}

func (h *Handler) IdentifyBrowserHandoff(w http.ResponseWriter, r *http.Request) {
	browserHandoffHeaders(w)
	if _, ok := h.approvedAppleBrowserReturn(r.Header.Get("Origin")); !ok {
		writeBrowserHandoffError(w, errBrowserHandoff)
		return
	}
	var body struct {
		Code string `json:"code"`
	}
	if !decodeBrowserHandoffBody(w, r, &body) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_request", "Enter a browser sign-in code.")
		return
	}
	digest, ok := browserHandoffDigest(body.Code)
	if !ok {
		writeBrowserHandoffError(w, errBrowserHandoff)
		return
	}
	identity, err := h.svc.identifyBrowserHandoff(r.Context(), digest)
	if err != nil {
		writeBrowserHandoffError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, identity)
}

func (h *Handler) RedeemBrowserHandoff(w http.ResponseWriter, r *http.Request) {
	browserHandoffHeaders(w)
	if _, ok := h.approvedAppleBrowserReturn(r.Header.Get("Origin")); !ok {
		writeBrowserHandoffError(w, errBrowserHandoff)
		return
	}
	var body struct {
		Code      string `json:"code"`
		BrowserID string `json:"browser_id"`
	}
	if !decodeBrowserHandoffBody(w, r, &body) || !validBrowserChallenge(body.BrowserID) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_request", "A valid browser identity is required.")
		return
	}
	digest, ok := browserHandoffDigest(body.Code)
	if !ok {
		writeBrowserHandoffError(w, errBrowserHandoff)
		return
	}
	result, err := h.svc.redeemBrowserHandoff(r.Context(), digest, body.BrowserID, r.UserAgent())
	if err != nil {
		writeBrowserHandoffError(w, err)
		return
	}
	h.signedIn(w, result.InstallID, result)
}
