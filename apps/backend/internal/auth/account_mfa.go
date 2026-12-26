package auth

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/mail"
)

// Two-step verification (docs/kaata-accounts.md §6.16). While it is on, every
// way to sign in also takes a code from an authenticator app (RFC 6238, the
// defaults every app supports) or one of ten recovery codes that work once.

const (
	totpPeriod     = 30 // seconds
	totpSkew       = 1  // steps a phone's clock may be off
	mfaSecretBytes = 20
	// mfaSetupWindow: a set-up that was started and left is not picked up later.
	mfaSetupWindow = time.Hour

	recoveryCodeCount  = 10
	recoveryCodeLength = 8
	// No I, L, O or U: normalizeRecoveryCode reads them as the digits they look like.
	recoveryAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
)

var (
	// ErrMFARequired: the first step was right and a code is missing (403
	// mfa_required). Nothing of the sign-in was written; the app sends the same
	// request again with mfa_code.
	ErrMFARequired = errors.New("a second step is required")
	// ErrMFACode: wrong, or used before (403 mfa_invalid_code).
	ErrMFACode = errors.New("the second-step code is wrong or was used")
	ErrMFAOn   = errors.New("two-step verification is already on")
	ErrMFAOff  = errors.New("two-step verification is not on")
)

// mfaLimits: a code has a million values and about three are right at a time,
// so the tries of a whole day are few.
var mfaLimits = []mailLimit{
	{loginWindow, loginMaxAttempts, "minutes"},
	{24 * time.Hour, 30, "day"},
}

// ---------- codes ----------

var base32Secret = base32.StdEncoding.WithPadding(base32.NoPadding)

// totpAt is the RFC 6238 code of one 30-second step: HMAC-SHA1, six digits.
func totpAt(secret []byte, step int64) string {
	var counter [8]byte
	binary.BigEndian.PutUint64(counter[:], uint64(step))
	mac := hmac.New(sha1.New, secret)
	mac.Write(counter[:])
	sum := mac.Sum(nil)
	at := sum[len(sum)-1] & 0x0f
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(sum[at:at+4])&0x7fffffff)%1_000_000)
}

// matchTOTP returns the step a code belongs to, comparing every step that is
// still allowed so the time taken says nothing.
func matchTOTP(secret []byte, code string, now time.Time) (int64, bool) {
	current := now.Unix() / totpPeriod
	var step int64
	found := 0
	for s := current - totpSkew; s <= current+totpSkew; s++ {
		same := subtle.ConstantTimeCompare([]byte(totpAt(secret, s)), []byte(code))
		step = int64(subtle.ConstantTimeSelect(same, int(s), int(step)))
		found |= same
	}
	return step, found == 1
}

func newRecoveryCode() (string, error) {
	raw := make([]byte, recoveryCodeLength)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("generate recovery code: %w", err)
	}
	for i, b := range raw {
		raw[i] = recoveryAlphabet[int(b)%len(recoveryAlphabet)] // 256 is a multiple of 32
	}
	return string(raw[:4]) + "-" + string(raw[4:]), nil
}

// normalizeRecoveryCode reads a code as people type it; "" when it cannot be one.
func normalizeRecoveryCode(raw string) string {
	code := strings.Map(func(r rune) rune {
		switch {
		case r == 'I' || r == 'L':
			return '1'
		case r == 'O':
			return '0'
		case strings.ContainsRune(recoveryAlphabet, r):
			return r
		case r == ' ' || r == '-' || r == '–' || r == '\u00a0' || r == '\u200c' || isBidiControl(r):
			return -1
		default:
			return '?'
		}
	}, strings.ToUpper(foldDigits(strings.TrimSpace(raw))))
	if len(code) != recoveryCodeLength || strings.Contains(code, "?") {
		return ""
	}
	return code
}

func (s *Service) recoveryHash(accountID, code string) []byte {
	mac := hmac.New(sha256.New, s.derivedKey("kaata-recovery-code-v1"))
	mac.Write([]byte(accountID))
	mac.Write([]byte{0})
	mac.Write([]byte(code))
	return mac.Sum(nil)
}

// ---------- the secret at rest ----------

func (s *Service) mfaCipher() (cipher.AEAD, error) {
	block, err := aes.NewCipher(s.derivedKey("kaata-mfa-secret-v1"))
	if err != nil {
		return nil, fmt.Errorf("authenticator cipher: %w", err)
	}
	return cipher.NewGCM(block)
}

func (s *Service) sealSecret(accountID string, secret []byte) ([]byte, error) {
	aead, err := s.mfaCipher()
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, fmt.Errorf("seal authenticator secret: %w", err)
	}
	return aead.Seal(nonce, nonce, secret, []byte(accountID)), nil
}

func (s *Service) openSecret(accountID string, sealed []byte) ([]byte, error) {
	aead, err := s.mfaCipher()
	if err != nil {
		return nil, err
	}
	if len(sealed) < aead.NonceSize() {
		return nil, errors.New("open authenticator secret: too short")
	}
	secret, err := aead.Open(nil, sealed[:aead.NonceSize()], sealed[aead.NonceSize():], []byte(accountID))
	if err != nil {
		// The server's own secret changed: nobody's codes can be checked.
		return nil, fmt.Errorf("open authenticator secret: %w", err)
	}
	return secret, nil
}

// ---------- the second step ----------

func mfaOn(ctx context.Context, q queryRower, accountID string) (bool, error) {
	var on bool
	if err := q.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM account_mfa WHERE account_id = $1::uuid AND enabled_at IS NOT NULL)
	`, accountID).Scan(&on); err != nil {
		return false, fmt.Errorf("read two-step verification: %w", err)
	}
	return on, nil
}

// admitSecondStep counts one try of a code BEFORE the transaction that checks
// it, so a refusal that rolls that one back still counts. id is what the first
// step proved: someone who has the password can spend its tries, not those of
// the owner's Google account. The returned function forgets them after a success.
func (s *Service) admitSecondStep(ctx context.Context, id, code string) (func(), error) {
	if strings.TrimSpace(code) == "" {
		return func() {}, nil
	}
	key, err := s.admitWithin(ctx, throttleMFA, id, mfaLimits)
	if err != nil {
		return nil, err
	}
	return func() {
		if err := clearThrottle(ctx, s.pool, throttleMFA, key); err != nil {
			log.Printf("auth/mfa: clearing a second-step throttle failed: %v", err)
		}
	}, nil
}

// secondStep passes an account without two-step verification, and otherwise
// uses up the code. It runs in the caller's transaction: when that is rolled
// back, the code can be sent again.
func (s *Service) secondStep(ctx context.Context, tx pgx.Tx, accountID, installID, raw string) error {
	var sealed []byte
	var lastStep int64
	var sameInstall bool
	err := tx.QueryRow(ctx, `
		SELECT secret, last_step, last_install IS NOT DISTINCT FROM $2::uuid FROM account_mfa
		WHERE account_id = $1::uuid AND enabled_at IS NOT NULL FOR UPDATE
	`, accountID, installID).Scan(&sealed, &lastStep, &sameInstall)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read two-step verification: %w", err)
	}
	if strings.TrimSpace(raw) == "" {
		return ErrMFARequired
	}
	if code, err := normalizeCode(raw); err == nil {
		secret, err := s.openSecret(accountID, sealed)
		if err != nil {
			return err
		}
		step, ok := matchTOTP(secret, code, time.Now())
		if !ok || step < lastStep || (step == lastStep && !sameInstall) {
			return ErrMFACode
		}
		if _, err := tx.Exec(ctx, `
			UPDATE account_mfa SET last_step = $2, last_install = $3::uuid WHERE account_id = $1::uuid
		`, accountID, step, installID); err != nil {
			return fmt.Errorf("use authenticator code: %w", err)
		}
		return nil
	}
	code := normalizeRecoveryCode(raw)
	if code == "" {
		return ErrMFACode
	}
	tag, err := tx.Exec(ctx, `
		UPDATE account_recovery_codes SET used_at = COALESCE(used_at, NOW()), used_by_install = $3::uuid
		WHERE account_id = $1::uuid AND code_hash = $2
		  AND (used_at IS NULL OR (used_by_install = $3::uuid AND used_at > NOW() - make_interval(secs => $4)))
	`, accountID, s.recoveryHash(accountID, code), installID, codeReplayWindow.Seconds())
	if err != nil {
		return fmt.Errorf("use recovery code: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return ErrMFACode
	}
	return nil
}

// confirmWithSecondStep is the only way to confirm while two-step verification
// is on: a password or a mailbox is only the first step.
func (s *Service) confirmWithSecondStep(ctx context.Context, claims *SessionClaims, code string) error {
	if strings.TrimSpace(code) == "" {
		return ErrMFARequired
	}
	forget, err := s.admitSecondStep(ctx, "account:"+claims.AccountID, code)
	if err != nil {
		return err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return err
	}
	if err := s.secondStep(ctx, tx, claims.AccountID, claims.InstallID, code); err != nil {
		return err
	}
	if err := markConfirmed(ctx, tx, claims); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit confirmation: %w", err)
	}
	forget()
	return nil
}

// ---------- turning it on and off ----------

// MFASetup makes a new authenticator secret. Sign-in asks for codes only after
// EnableMFA has seen one that this secret made.
func (s *Service) MFASetup(ctx context.Context, claims *SessionClaims) (secret, link string, err error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return "", "", fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return "", "", err
	}
	if on, err := mfaOn(ctx, tx, claims.AccountID); err != nil {
		return "", "", err
	} else if on {
		return "", "", ErrMFAOn
	}
	if err := s.requireConfirmed(ctx, tx, claims); err != nil {
		return "", "", err
	}
	raw := make([]byte, mfaSecretBytes)
	if _, err := rand.Read(raw); err != nil {
		return "", "", fmt.Errorf("generate authenticator secret: %w", err)
	}
	sealed, err := s.sealSecret(claims.AccountID, raw)
	if err != nil {
		return "", "", err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO account_mfa (account_id, secret) VALUES ($1::uuid, $2)
		ON CONFLICT (account_id) DO UPDATE SET secret = EXCLUDED.secret, created_at = NOW(), last_step = 0, last_install = NULL
	`, claims.AccountID, sealed); err != nil {
		return "", "", fmt.Errorf("store authenticator secret: %w", err)
	}
	// What the authenticator app calls this entry.
	name, _, _, err := confirmAddress(ctx, tx, claims.AccountID)
	if err != nil {
		return "", "", err
	}
	if name == "" {
		if err := tx.QueryRow(ctx, `SELECT account_number::text FROM accounts WHERE id = $1::uuid`, claims.AccountID).Scan(&name); err != nil {
			return "", "", fmt.Errorf("read account number: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return "", "", fmt.Errorf("commit two-step setup: %w", err)
	}
	secret = base32Secret.EncodeToString(raw)
	return secret, "otpauth://totp/Kaata:" + url.PathEscape(name) + "?issuer=Kaata&secret=" + secret, nil
}

// EnableMFA turns two-step verification on with the first code of the new
// secret, and returns the recovery codes, which are never shown again.
func (s *Service) EnableMFA(ctx context.Context, claims *SessionClaims, rawCode, lang string) ([]string, error) {
	code, err := normalizeCode(rawCode)
	if err != nil {
		return nil, err
	}
	forget, err := s.admitSecondStep(ctx, "setup:"+claims.AccountID, code)
	if err != nil {
		return nil, err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return nil, err
	}
	var sealed []byte
	var on, current bool
	err = tx.QueryRow(ctx, `
		SELECT secret, enabled_at IS NOT NULL, created_at > NOW() - make_interval(secs => $2)
		FROM account_mfa WHERE account_id = $1::uuid FOR UPDATE
	`, claims.AccountID, mfaSetupWindow.Seconds()).Scan(&sealed, &on, &current)
	switch {
	case errors.Is(err, pgx.ErrNoRows) || (err == nil && !on && !current):
		return nil, ErrMFAOff
	case err != nil:
		return nil, fmt.Errorf("read two-step setup: %w", err)
	case on:
		return nil, ErrMFAOn
	}
	secret, err := s.openSecret(claims.AccountID, sealed)
	if err != nil {
		return nil, err
	}
	step, ok := matchTOTP(secret, code, time.Now())
	if !ok {
		return nil, ErrMFACode
	}
	if _, err := tx.Exec(ctx, `
		UPDATE account_mfa SET enabled_at = NOW(), last_step = $2, last_install = $3::uuid WHERE account_id = $1::uuid
	`, claims.AccountID, step, claims.InstallID); err != nil {
		return nil, fmt.Errorf("turn on two-step verification: %w", err)
	}
	codes, err := s.replaceRecoveryCodes(ctx, tx, claims.AccountID)
	if err != nil {
		return nil, err
	}
	if err := s.noticeToOwner(ctx, tx, claims.AccountID, mail.KindTwoStepOn, lang); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit two-step verification: %w", err)
	}
	s.outbox.Nudge()
	forget()
	return codes, nil
}

func (s *Service) replaceRecoveryCodes(ctx context.Context, tx pgx.Tx, accountID string) ([]string, error) {
	if _, err := tx.Exec(ctx, `DELETE FROM account_recovery_codes WHERE account_id = $1::uuid`, accountID); err != nil {
		return nil, fmt.Errorf("drop recovery codes: %w", err)
	}
	codes := make([]string, 0, recoveryCodeCount)
	for len(codes) < recoveryCodeCount {
		code, err := newRecoveryCode()
		if err != nil {
			return nil, err
		}
		tag, err := tx.Exec(ctx, `
			INSERT INTO account_recovery_codes (account_id, code_hash) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING
		`, accountID, s.recoveryHash(accountID, normalizeRecoveryCode(code)))
		if err != nil {
			return nil, fmt.Errorf("store recovery code: %w", err)
		}
		if tag.RowsAffected() == 1 {
			codes = append(codes, code)
		}
	}
	return codes, nil
}

// changeMFA runs one change of an account that has two-step verification on, in
// a session that confirmed.
func (s *Service) changeMFA(ctx context.Context, claims *SessionClaims, change func(pgx.Tx) error) error {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return err
	}
	if on, err := mfaOn(ctx, tx, claims.AccountID); err != nil {
		return err
	} else if !on {
		return ErrMFAOff
	}
	if err := s.requireConfirmed(ctx, tx, claims); err != nil {
		return err
	}
	if err := change(tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit two-step change: %w", err)
	}
	s.outbox.Nudge()
	return nil
}

// NewRecoveryCodes replaces the recovery codes: the old ones stop working.
func (s *Service) NewRecoveryCodes(ctx context.Context, claims *SessionClaims) ([]string, error) {
	var codes []string
	err := s.changeMFA(ctx, claims, func(tx pgx.Tx) error {
		var err error
		codes, err = s.replaceRecoveryCodes(ctx, tx, claims.AccountID)
		return err
	})
	return codes, err
}

// DisableMFA turns two-step verification off. Off already is a success.
func (s *Service) DisableMFA(ctx context.Context, claims *SessionClaims, lang string) error {
	err := s.changeMFA(ctx, claims, func(tx pgx.Tx) error {
		return s.dropMFA(ctx, tx, claims.AccountID, lang)
	})
	if errors.Is(err, ErrMFAOff) {
		return nil
	}
	return err
}

// ResetMFA turns it off for someone who lost their phone and their recovery
// codes. Only the operator calls it, after checking who is asking. It says
// whether it was on.
func (s *Service) ResetMFA(ctx context.Context, accountID string) (bool, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return false, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockIdentityAccount(ctx, tx, accountID); err != nil {
		return false, err
	}
	on, err := mfaOn(ctx, tx, accountID)
	if err != nil || !on {
		return false, err
	}
	var lang string
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE((SELECT COALESCE(NULLIF(app_locale, ''), device_locale) FROM installs
		                  WHERE account_id = $1::uuid ORDER BY last_seen_at DESC LIMIT 1), '')
	`, accountID).Scan(&lang); err != nil {
		return false, fmt.Errorf("read account language: %w", err)
	}
	if err := s.dropMFA(ctx, tx, accountID, lang); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit two-step reset: %w", err)
	}
	s.outbox.Nudge()
	return true, nil
}

func (s *Service) dropMFA(ctx context.Context, tx pgx.Tx, accountID, lang string) error {
	for _, table := range []string{"account_recovery_codes", "account_mfa"} {
		if _, err := tx.Exec(ctx, `DELETE FROM `+table+` WHERE account_id = $1::uuid`, accountID); err != nil {
			return fmt.Errorf("turn off two-step verification: %w", err)
		}
	}
	return s.noticeToOwner(ctx, tx, accountID, mail.KindTwoStepOff, lang)
}

// mfaState is two-step verification as the account's owner sees it.
type mfaState struct {
	Enabled           bool `json:"enabled"`
	RecoveryCodesLeft int  `json:"recovery_codes_left"`
}

func readMFAState(ctx context.Context, q queryRower, accountID string) (mfaState, error) {
	var state mfaState
	err := q.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM account_mfa WHERE account_id = $1::uuid AND enabled_at IS NOT NULL),
		       (SELECT COUNT(*) FROM account_recovery_codes WHERE account_id = $1::uuid AND used_at IS NULL)
	`, accountID).Scan(&state.Enabled, &state.RecoveryCodesLeft)
	if err != nil {
		return mfaState{}, fmt.Errorf("read two-step verification: %w", err)
	}
	return state, nil
}
