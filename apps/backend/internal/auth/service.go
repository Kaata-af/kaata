package auth

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/api/idtoken"

	"github.com/matee/kaata-backend/internal/mail"
)

const ProviderGoogle = "google"
const ProviderApple = "apple"

// maxTokenAge is a GENEROUS outer bound on a Google ID token's `iat` — set to
// the token's own lifetime so it defers entirely to idtoken.Validate's `exp`
// check (the authoritative freshness guard, enforced against server time). It
// is NOT a tight "minted within minutes" replay window anymore: that broke
// real sign-ins whenever the BACKEND host clock drifted ahead of real time
// (`iat` is Google's accurate timestamp, so `time.Since(iat)` ballooned and
// every token 401'd as "stale" — the exact production outage). At 1h this can
// never reject a token Validate already accepted; it only fires on gross host
// clock skew, and then the logged age says so. Fix the host's NTP, not this.
const maxTokenAge = time.Hour

// maxClockSkewAhead tolerates a token `iat` that looks future-dated from the
// server (host clock running behind). Generous (15m) so ordinary skew never
// blocks sign-in, while still rejecting an implausibly future-dated forgery.
const maxClockSkewAhead = 15 * time.Minute

type Service struct {
	pool              *pgxpool.Pool
	googleWebClientID string
	appleClientID     string
	// appleServicesID: the Sign in with Apple SERVICES ID (e.g. af.kaata.auth)
	// — the audience of identity tokens minted by the Android/web OAuth flow
	// (appleid.apple.com authorize → form_post trampoline). Empty = that flow
	// is disabled; the native-iOS bundle-id audience keeps working.
	appleServicesID string
	sessionSecret   string
	sharedRecords   SharedRecordNotifier
	// outbox queues the email-account codes and notices (internal/mail).
	// nil or disabled: the code endpoints answer 503 email_unavailable.
	outbox *mail.Outbox
}

// SetMailOutbox wires email delivery for Kaata email accounts.
func (s *Service) SetMailOutbox(o *mail.Outbox) { s.outbox = o }

func NewService(pool *pgxpool.Pool, googleWebClientID, sessionSecret string) *Service {
	// Built now, so the first unknown identifier after a boot costs what every
	// other sign-in costs.
	dummyHash()
	return &Service{
		pool:              pool,
		googleWebClientID: googleWebClientID,
		sessionSecret:     sessionSecret,
	}
}

// SetAppleClientID wires the Apple audience (the app's bundle id) for
// /v1/auth/apple. When empty, Apple sign-in is rejected. Called at startup from
// config so NewService's signature (and its existing callers) stay unchanged.
func (s *Service) SetAppleClientID(id string) { s.appleClientID = id }

// SetAppleServicesID wires the Services-ID audience for the Android/web
// Sign in with Apple flow. Empty disables that flow.
func (s *Service) SetAppleServicesID(id string) { s.appleServicesID = id }

// AppleServicesID exposes the configured Services ID for the web-flow
// trampoline handlers.
func (s *Service) AppleServicesID() string { return s.appleServicesID }

// User is the display block returned to the mobile client.
type User struct {
	Sub        string `json:"sub,omitempty"`
	Email      string `json:"email,omitempty"`
	Name       string `json:"name,omitempty"`
	PictureURL string `json:"picture_url,omitempty"`
	// Phone is the account-level phone the shopkeeper saved (E.164), returned so
	// a reinstalled device can prefill it on sign-in. Empty when none stored.
	// Unlike email/name/picture (Google-asserted) this is user-supplied via
	// PUT /v1/account/phone — Google sign-in never provides a phone number.
	Phone string `json:"phone,omitempty"`
	// Username is the optional profile handle, visible in people search while
	// discovery is enabled and usable for sign-in if HasPassword is true.
	Username string `json:"username,omitempty"`
	// HasPassword: the account can also sign in with email/username + password.
	HasPassword bool `json:"has_password"`
}

// PendingVaultRegistration lets a mobile install that already minted
// its default vault locally (the common Phase 2 case via migration 007)
// register that vault with the server in the SAME round-trip as sign-in.
type PendingVaultRegistration struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Currency    string `json:"currency,omitempty"`
	CreatedAtMS int64  `json:"created_at_ms,omitempty"`
	// VaultTrustAnchorPubkey is the owner device's Ed25519 public key, the
	// vault's local-CA mesh trust anchor — std or URL-safe base64 of 32
	// bytes. It MUST be carried here: this block is the ONLY way a kaata
	// that already existed on the phone before sign-in reaches the server,
	// and until 2026-09 the field did not exist, so those vaults landed with
	// vaults.vault_trust_anchor_pubkey NULL. An anchor-less server row turns
	// the whole M2 membership-chain path off (internal/sync/service.go's
	// `len(vaultAnchor) == ed25519.PublicKeySize` gate), which drops a
	// joiner's own admission onto the legacy owner-only role matrix and
	// refuses it forever — the "member never appears on my first kaata" bug.
	// Omitted (or malformed) is still accepted: a vault with no anchor is a
	// valid legacy/server-anchored vault, and refusing the SIGN-IN over it
	// would be far worse than registering it anchor-less. POST /v1/vaults
	// fills a NULL anchor for the owner later (vaults.Service.Create).
	VaultTrustAnchorPubkey string `json:"vault_trust_anchor_pubkey,omitempty"`
}

// decodeAnchorPubkey parses a client-supplied trust anchor. Returns nil for
// an absent or malformed value — never an error, because this is only ever
// reached from the sign-in path, where a bad anchor must not cost the user
// their session (see PendingVaultRegistration.VaultTrustAnchorPubkey). Both
// encodings are accepted: mobile's pair-QR uses URL-safe base64 while
// POST /v1/vaults uses the standard alphabet.
func decodeAnchorPubkey(s string) []byte {
	if s == "" {
		return nil
	}
	decoded, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		decoded, err = base64.RawURLEncoding.DecodeString(s)
	}
	if err != nil || len(decoded) != 32 {
		return nil
	}
	return decoded
}

// upsertPendingVault registers — or idempotently re-registers — a vault the
// mobile install minted locally before sign-in, returning the row's TRUE
// owner so the caller can detect a vault_id collision. Split out of
// SignInWithGoogle purely so this can be tested: the sign-in entry point
// needs a live Google ID token, and it is the anchor semantics below, not
// the token plumbing, that the "member never adds on my first kaata" bug
// turned on.
//
// The anchor is carried through verbatim (nil → SQL NULL, which the column's
// CHECK allows). On conflict it is a ONE-WAY NULL→value fill, gated on the
// stored row already being ours:
//
//   - an anchor is the vault's root of trust, so a later registration must
//     never silently ROTATE one;
//   - a row with NO anchor is exactly what this path used to create, and an
//     anchor-less server row turns the M2 membership chain off, so filling it
//     is how such a vault heals;
//   - the owner gate lives INSIDE the statement, not in the caller's
//     collision check, because that check only runs after the UPDATE has
//     already been applied.
func upsertPendingVault(
	ctx context.Context,
	tx pgx.Tx,
	accountID string,
	pending *PendingVaultRegistration,
	currency string,
	createdAt time.Time,
) (string, error) {
	var existingOwner string
	err := tx.QueryRow(ctx, `
		INSERT INTO vaults (vault_id, owner_account_id, name, currency, vault_epoch, created_at, vault_trust_anchor_pubkey)
		VALUES ($1::uuid, $2::uuid, $3, $4, 0, $5, $6)
		ON CONFLICT (vault_id) DO UPDATE
		SET vault_trust_anchor_pubkey = CASE
			WHEN vaults.vault_trust_anchor_pubkey IS NULL
			 AND vaults.owner_account_id = EXCLUDED.owner_account_id
			 AND EXCLUDED.vault_trust_anchor_pubkey IS NOT NULL
			THEN EXCLUDED.vault_trust_anchor_pubkey
			ELSE vaults.vault_trust_anchor_pubkey
		END
		RETURNING owner_account_id::text
	`, pending.ID, accountID, pending.Name, currency, createdAt,
		decodeAnchorPubkey(pending.VaultTrustAnchorPubkey)).Scan(&existingOwner)
	if err != nil {
		return "", fmt.Errorf("upsert vault: %w", err)
	}
	return existingOwner, nil
}

// GoogleSignInResult is the response shape for POST /v1/auth/google.
type GoogleSignInResult struct {
	SessionJWT        string  `json:"session_jwt"`
	InstallID         string  `json:"install_id,omitempty"`
	AccountID         string  `json:"account_id"`
	DefaultVaultID    *string `json:"default_vault_id"`
	DeletionCancelled bool    `json:"deletion_cancelled,omitempty"`
	User              User    `json:"user"`
	// replaced: this browser's earlier installs whose session just ended. The
	// handler drops their cached verdicts; clients never see them.
	replaced []string
}

// providerProof is what a verified Google or Apple token says about its owner.
type providerProof struct {
	provider      string
	sub           string
	email         string
	emailVerified bool
	name          string
	picture       string
}

func (p providerProof) profile() AccountProfile {
	return AccountProfile{
		Email:           p.email,
		EmailNormalized: normalizeEmail(p.email),
		EmailVerified:   p.emailVerified,
		Name:            p.name,
		PictureURL:      p.picture,
	}
}

// SignInWithGoogle is the full Phase 2 sign-in pipeline:
//
//  1. Verify Google ID token (signature, audience, expiry, email_verified, iat freshness)
//  2. Resolve-or-create the account via account_identities (M1 — see
//     resolveOrCreateAccount in identity.go; google_sub is still
//     dual-written for new accounts this release)
//  3. Ensure installs row exists
//  4. Upsert auth_credentials row keyed by (install_id, provider), bound to account_id
//  5. Optionally register a pending vault as owned by this account
//  6. Issue a session JWT for the stored install platform
func (s *Service) SignInWithGoogle(
	ctx context.Context,
	installID, idTokenStr string,
	pending *PendingVaultRegistration,
	sw SwitchOptions,
) (GoogleSignInResult, error) {
	proof, err := s.verifyGoogleToken(ctx, idTokenStr, sw.Platform, sw.Nonce)
	if err != nil {
		return GoogleSignInResult{}, err
	}
	return s.signInWithProof(ctx, installID, proof, pending, sw)
}

// verifyGoogleToken checks a Google ID token. A browser's token must carry the
// nonce of the request it was made for; the phones send none.
func (s *Service) verifyGoogleToken(ctx context.Context, idTokenStr, platform, expectedNonce string) (providerProof, error) {
	if s.googleWebClientID == "" {
		return providerProof{}, errors.New("google web client id not configured")
	}
	if platform == "web" && !validBrowserChallenge(expectedNonce) {
		return providerProof{}, errors.New("browser sign-in nonce is required")
	}

	payload, err := idtoken.Validate(ctx, idTokenStr, s.googleWebClientID)
	if err != nil {
		return providerProof{}, fmt.Errorf("verify google id token: %w", err)
	}
	nonce, _ := payload.Claims["nonce"].(string)
	if err := verifyProviderNonce(expectedNonce, nonce); err != nil {
		return providerProof{}, err
	}

	// Pin the issuer. idtoken.Validate checks signature/exp/aud but NOT iss, and
	// its ES256 branch also trusts Google's IAP cert endpoint (whose tokens carry
	// iss=https://cloud.google.com/iap) — a different Google signing domain. Only
	// real Google Sign-In tokens carry the accounts.google.com issuer.
	switch payload.Issuer {
	case "accounts.google.com", "https://accounts.google.com":
	default:
		return providerProof{}, fmt.Errorf("google id token has unexpected issuer %q", payload.Issuer)
	}

	if payload.Subject == "" {
		return providerProof{}, errors.New("google id token missing sub claim")
	}

	// email_verified gate. The id_token carries this claim from Google's
	// own verification. If false, the email is attacker-controlled.
	if v, ok := payload.Claims["email_verified"].(bool); !ok || !v {
		return providerProof{}, errors.New("google account email is not verified")
	}

	// iat sanity: Google always sets `iat`; absence indicates a malformed/forged
	// token slipping past the signature check (defense in depth). We do NOT use a
	// tight "minted within minutes" window anymore — it was rejecting legitimate
	// sign-ins whenever the BACKEND host clock drifted ahead of real time (NTP),
	// because `iat` is Google's accurate timestamp and `time.Since(iat)` then
	// looks large. The authoritative freshness guard is the token's `exp`, which
	// idtoken.Validate already enforces against server time (Google tokens live
	// ~1h). maxTokenAge is kept only as a generous outer bound (≈ token lifetime)
	// so it can never reject a token that Validate already accepted; if it ever
	// DOES fire, the logged age tells us the host clock is grossly skewed.
	iatAny, ok := payload.Claims["iat"].(float64)
	if !ok {
		return providerProof{}, errors.New("google id token missing iat claim")
	}
	iat := time.Unix(int64(iatAny), 0)
	age := time.Since(iat)
	// Reject an implausibly future-dated token (forgery / gross skew), with a
	// tolerant window for ordinary clock skew. Log the actual age for diagnosis.
	if age < -maxClockSkewAhead {
		return providerProof{}, fmt.Errorf(
			"google id token iat is in the future (age %s; host clock likely behind)", age)
	}
	if age > maxTokenAge {
		return providerProof{}, fmt.Errorf(
			"google id token is stale (iat age %s > %s; host clock likely ahead / NTP)", age, maxTokenAge)
	}

	proof := providerProof{provider: ProviderGoogle, sub: payload.Subject, emailVerified: true}
	proof.email, _ = payload.Claims["email"].(string)
	proof.name, _ = payload.Claims["name"].(string)
	proof.picture, _ = payload.Claims["picture"].(string)
	return proof, nil
}

// SignInWithApple verifies an Apple identity token and resolves-or-creates the
// account, mirroring SignInWithGoogle for provider='apple'. It intentionally
// does NOT take a pending_vault_registration: an Apple-onboarding install
// registers its default vault via the existing POST /v1/vaults follow-up (the
// same path the no-pending Google branch uses), which keeps this small and
// avoids duplicating the vault-canonicalisation logic in the working Google path.
//
// name/email are present only on the FIRST Apple sign-in for a given Apple ID
// (Apple omits them afterwards), and email may be a private-relay address — so
// we never clobber a stored non-empty profile with a later empty one.
func (s *Service) SignInWithApple(
	ctx context.Context,
	installID, idTokenStr, displayName string,
	sw SwitchOptions,
) (GoogleSignInResult, error) {
	proof, err := s.verifyAppleToken(ctx, idTokenStr, sw.Platform, sw.Nonce)
	if err != nil {
		return GoogleSignInResult{}, err
	}
	proof.name = strings.TrimSpace(displayName)
	return s.signInWithProof(ctx, installID, proof, nil, sw)
}

// verifyAppleToken checks an Apple identity token. Two legitimate audiences:
// the bundle id (native iOS flow) and the Services ID (Android/web flow), see
// VerifyAppleIDToken. A browser's token must carry its request's nonce.
func (s *Service) verifyAppleToken(ctx context.Context, idTokenStr, platform, expectedNonce string) (providerProof, error) {
	if s.appleClientID == "" {
		return providerProof{}, errors.New("apple client id not configured")
	}
	audiences := []string{s.appleClientID, s.appleServicesID}
	if platform == "web" {
		if !validBrowserChallenge(expectedNonce) {
			return providerProof{}, errors.New("browser sign-in nonce is required")
		}
		// A browser sign-in uses the registered Services ID, never an unrelated
		// native token. Native clients keep the pre-existing audience set.
		audiences = []string{s.appleServicesID}
	}
	payload, err := VerifyAppleIDToken(ctx, idTokenStr, audiences...)
	if err != nil {
		return providerProof{}, fmt.Errorf("verify apple id token: %w", err)
	}
	if err := verifyProviderNonce(expectedNonce, payload.Nonce); err != nil {
		return providerProof{}, err
	}
	return providerProof{provider: ProviderApple, sub: payload.Sub, email: payload.Email, emailVerified: payload.EmailVerified}, nil
}

// signInWithProof signs an install in to the account that a verified Google or
// Apple account opens, creating it on the first sign-in. One transaction:
// resolve-or-create (identity.go), then the shared sign-in tail (signin.go).
func (s *Service) signInWithProof(
	ctx context.Context,
	installID string,
	proof providerProof,
	pending *PendingVaultRegistration,
	sw SwitchOptions,
) (GoogleSignInResult, error) {
	result, acct, err := s.providerSignIn(ctx, proof.profile(), signInTail{
		provider:    proof.provider,
		providerSub: proof.sub,
		installID:   installID,
		sw:          sw,
		credEmail:   proof.email,
		credName:    proof.name,
		credPicture: proof.picture,
		pending:     pending,
	})
	if err != nil {
		return GoogleSignInResult{}, err
	}
	result.User = User{
		Sub:         proof.sub,
		Email:       proof.email,
		Name:        acct.name,
		PictureURL:  proof.picture,
		Phone:       acct.phone,
		Username:    acct.username,
		HasPassword: acct.hasPassword,
	}
	return result, nil
}

// UpdateAccountPhone upserts the account-level phone (E.164), or clears it when
// phone is empty. Stored on accounts.phone_e164 so it round-trips to a
// reinstalled device via the /v1/auth/google response. Identity/display only —
// never an ACL key — so no uniqueness or format constraint here (the client
// normalizes before sending).
func (s *Service) UpdateAccountPhone(ctx context.Context, accountID, phone string) error {
	var val any
	if strings.TrimSpace(phone) == "" {
		val = nil
	} else {
		val = phone
	}
	result, err := s.pool.Exec(ctx, `
		UPDATE accounts SET phone_e164 = $2 WHERE id = $1::uuid AND pending_delete_at IS NULL
	`, accountID, val)
	if err != nil {
		return fmt.Errorf("update account phone: %w", err)
	}
	if result.RowsAffected() != 1 {
		return ErrSessionRevoked
	}
	return nil
}

// SignOut removes every credential of the install, whichever provider minted
// it (one live credential per install, docs/kaata-accounts.md §6). provider is
// the session's own and only kept for callers' logs.
func (s *Service) SignOut(ctx context.Context, installID, provider string) error {
	_ = provider
	_, err := s.pool.Exec(ctx, `DELETE FROM auth_credentials WHERE install_id = $1`, installID)
	if err != nil {
		return fmt.Errorf("delete auth credential: %w", err)
	}
	return nil
}

// CheckCredentialRevoked returns (revoked, error).
//
// A missing row counts as revoked — a credential that was deleted via SignOut
// should not authorize further requests, even if the JWT hasn't expired yet.
//
// The check is bound to the JWT's account_id: after an account switch the
// (install_id, provider) row is DELETEd and re-inserted for the NEW account, so
// a leaked or residual JWT carrying the OLD account_id must not keep authorizing
// (and self-refreshing) against the new binding. A NULL stored account_id
// (legacy row) uses the install's explicit owner. Missing both ownership
// fields fails closed; a JWT cannot supply otherwise unknown attribution.
//
// Every sign-in and password reset gives the credential a fresh epoch.
// A password change removes the other installs' credentials.
func (s *Service) CheckCredentialRevoked(ctx context.Context, installID, provider, accountID string, epoch int64) (bool, error) {
	return s.checkCredential(ctx, &SessionClaims{InstallID: installID, Provider: provider, AccountID: accountID, Epoch: epoch})
}

func (s *Service) checkCredential(ctx context.Context, claims *SessionClaims) (bool, error) {
	var revokedAt *time.Time
	var storedAccountID *string
	var storedEpoch int64
	var inactive bool
	var platform string
	err := s.pool.QueryRow(ctx, `
		SELECT c.revoked_at, COALESCE(c.account_id,i.account_id)::text, c.session_epoch,
		       a.pending_delete_at IS NOT NULL OR a.disabled_at IS NOT NULL OR i.account_deleted_at IS NOT NULL
		       OR (i.account_id IS NOT NULL AND i.account_id <> a.id),
		       COALESCE(i.platform,'')
		FROM auth_credentials c JOIN installs i ON i.install_id=c.install_id
		JOIN accounts a ON a.id=COALESCE(c.account_id,i.account_id)
		WHERE c.install_id = $1 AND c.provider = $2
	`, claims.InstallID, claims.Provider).Scan(&revokedAt, &storedAccountID, &storedEpoch, &inactive, &platform)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return true, nil
	case err != nil:
		return false, fmt.Errorf("lookup auth credential: %w", err)
	}
	claims.checkedPlatform = &platform
	if storedAccountID == nil || (claims.AccountID != "" && *storedAccountID != claims.AccountID) {
		return true, nil
	}
	if storedEpoch != claims.Epoch {
		return true, nil
	}
	return revokedAt != nil || inactive, nil
}

// IssueRefreshJWT mints a new session JWT for an existing valid claim. The
// epoch stays: a refresh is the same session. Its stored end moves with it,
// because the list of devices leaves out a session whose token has run out.
func (s *Service) IssueRefreshJWT(ctx context.Context, claims *SessionClaims) (string, error) {
	return s.renewSession(ctx, s.pool, claims)
}

// Check the binding again in the write. A platform first reported during
// this check-in cannot lengthen its own session.
func (s *Service) renewSession(ctx context.Context, q execQuerier, claims *SessionClaims) (string, error) {
	now := time.Now().Truncate(time.Second)
	if claims.ExpiresAt != nil && !claims.ExpiresAt.After(now) {
		return "", ErrSessionRevoked
	}
	limit := phoneSessionLifetime
	if claims.checkedPlatform != nil {
		limit = sessionLifetime(*claims.checkedPlatform)
	}
	var expires time.Time
	err := q.QueryRow(ctx, `UPDATE auth_credentials c
		SET expires_at=CASE WHEN i.platform IN ('android','ios') THEN $5::timestamptz ELSE $6::timestamptz END
		FROM installs i, accounts a
		WHERE c.install_id=$1 AND c.provider=$2 AND c.session_epoch=$4 AND c.revoked_at IS NULL
		  AND i.install_id=c.install_id AND i.account_deleted_at IS NULL
		  AND a.id=COALESCE(c.account_id,i.account_id) AND a.id=$3::uuid
		  AND (i.account_id IS NULL OR i.account_id=a.id)
		  AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
		RETURNING c.expires_at`, claims.InstallID, claims.Provider, claims.AccountID, claims.Epoch,
		now.Add(limit), now.Add(SessionLifetime)).Scan(&expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrSessionRevoked
	}
	if err != nil {
		return "", fmt.Errorf("renew session: %w", err)
	}
	return signSessionUntil(s.sessionSecret, claims.AccountID, claims.InstallID, claims.Provider, claims.ProviderSub,
		claims.Epoch, expires)
}

// normalizeEmail mirrors Google's "dots and case don't matter" rule for
// gmail addresses, and lowercases everything else.
func normalizeEmail(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	at := strings.LastIndex(s, "@")
	if at < 0 {
		return s
	}
	local, domain := s[:at], s[at:]
	if domain == "@gmail.com" || domain == "@googlemail.com" {
		local = strings.ReplaceAll(local, ".", "")
		if i := strings.Index(local, "+"); i >= 0 {
			local = local[:i]
		}
		return local + "@gmail.com"
	}
	return local + domain
}
