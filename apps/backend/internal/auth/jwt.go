package auth

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Some shopkeepers go months between visits. Give a known phone a year
// between check-ins while keeping browsers and unknown installs at 30 days.
// This also lengthens the life of a copied token, so every authorization
// must check the current credential, epoch and account in the database.
const SessionLifetime = 30 * 24 * time.Hour
const phoneSessionLifetime = 365 * 24 * time.Hour

func sessionLifetime(platform string) time.Duration {
	if platform == "android" || platform == "ios" {
		return phoneSessionLifetime
	}
	return SessionLifetime
}

// RefreshIfOlderThan is the staleness threshold at which /v1/check-in
// will return a refreshed session_jwt.
const RefreshIfOlderThan = 7 * 24 * time.Hour

// SessionClaims is the payload of a session JWT.
//
// Subject (sub) = account_id. This is the CANONICAL identity for every
// authorized request. install_id and provider_sub are denormalized for
// convenience — most endpoints can authorize against (account_id) without
// touching auth_credentials, and the few that need install scope (sign-out,
// device-list) read it from the claim instead of an extra round-trip.
//
// M1 (sync v2 §4): the claim set is provider-agnostic — `provider` +
// `provider_sub` describe whichever identity minted the session ('google'
// today, 'phone_otp' later). There is deliberately NO google-specific
// claim. Tokens minted by older releases (or with extra claims) still
// parse: encoding/json — and therefore golang-jwt — ignores unknown JSON
// fields, so adding/removing denormalized claims never invalidates
// in-flight sessions.
type SessionClaims struct {
	AccountID   string `json:"account_id"`
	InstallID   string `json:"install_id"`
	Provider    string `json:"provider"`
	ProviderSub string `json:"provider_sub"`
	// Epoch is the credential's session epoch (auth_credentials.session_epoch,
	// docs/kaata-accounts.md §6). Each sign-in on an install gives its
	// credential a fresh one, so older JWTs of that install stop authorizing.
	// Absent (0) in legacy tokens, which match legacy rows until the next
	// sign-in. Kept below 2^53 so a JavaScript reader never rounds it.
	Epoch int64 `json:"ep,omitempty"`
	// From the credential lookup before check-in can backfill the install.
	// Never serialized into the token or accepted from a caller.
	checkedPlatform *string
	jwt.RegisteredClaims
}

// RefreshDue also upgrades existing 30-day phone tokens on first contact,
// including older builds that already persist session_jwt_refresh.
func (c *SessionClaims) RefreshDue() bool {
	return c.IssuedAtAge() > RefreshIfOlderThan ||
		(c.checkedPlatform != nil && sessionLifetime(*c.checkedPlatform) == phoneSessionLifetime &&
			c.IssuedAt != nil && c.ExpiresAt != nil && c.ExpiresAt.Sub(c.IssuedAt.Time) <= SessionLifetime)
}

// SignSession produces a session JWT signed with HS256. The secret must
// be a long random byte string (>= 32 bytes) set via JWT_SECRET in env.
// It carries epoch 0 (legacy); sign-in paths use SignSessionEpoch.
func SignSession(secret, accountID, installID, provider, providerSub string) (string, error) {
	return SignSessionEpoch(secret, accountID, installID, provider, providerSub, 0)
}

// SignSessionEpoch is SignSession for a credential with the given epoch.
func SignSessionEpoch(secret, accountID, installID, provider, providerSub string, epoch int64) (string, error) {
	return signSessionUntil(secret, accountID, installID, provider, providerSub, epoch, time.Now().Add(SessionLifetime))
}

func signSessionUntil(secret, accountID, installID, provider, providerSub string, epoch int64, expires time.Time) (string, error) {
	if secret == "" {
		return "", errors.New("session jwt secret is not configured")
	}
	if accountID == "" || installID == "" {
		return "", errors.New("account_id and install_id are required for session jwt")
	}
	now := time.Now()
	claims := SessionClaims{
		AccountID:   accountID,
		InstallID:   installID,
		Provider:    provider,
		ProviderSub: providerSub,
		Epoch:       epoch,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    SessionIssuer,
			Subject:   accountID,
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(expires),
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return tok.SignedString([]byte(secret))
}

// SessionIssuer is the iss claim minted by SignSession and required by
// ParseSession. Reusing the same constant in both places guarantees a
// token signed with our secret but intended for a DIFFERENT service
// (e.g. a sibling backend that happens to share the JWT secret in a
// future deploy) is rejected.
const SessionIssuer = "kaata-backend"

// ParseSession verifies a session JWT against the configured secret.
// Pinning the algorithm to HS256 is critical — without that check, the
// jwt library would accept "alg=none" tokens that any client could forge.
// Verifying iss is a defense-in-depth guard for shared-secret deploys.
func ParseSession(secret, token string) (*SessionClaims, error) {
	if secret == "" {
		return nil, errors.New("session jwt secret is not configured")
	}
	claims := &SessionClaims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (any, error) {
		if t.Method.Alg() != jwt.SigningMethodHS256.Alg() {
			return nil, fmt.Errorf("unexpected signing method: %s", t.Method.Alg())
		}
		return []byte(secret), nil
	}, jwt.WithIssuer(SessionIssuer))
	if err != nil {
		return nil, err
	}
	if !parsed.Valid {
		return nil, errors.New("token is not valid")
	}
	if claims.AccountID == "" {
		return nil, errors.New("token missing account_id claim")
	}
	return claims, nil
}

// IssuedAtAge returns how long ago the token was issued. Used by
// /v1/check-in to decide whether to refresh.
//
// A nil IssuedAt is treated as MaxInt64 ("infinitely old") rather than 0
// ("just minted"). The latter would silently skip the refresh path on any
// malformed token, which is exactly the wrong default — better to force a
// refresh so the next claims structure is well-formed, or to surface the
// problem via an outright failure.
func (c *SessionClaims) IssuedAtAge() time.Duration {
	if c.IssuedAt == nil {
		return time.Duration(1<<62 - 1)
	}
	return time.Since(c.IssuedAt.Time)
}
