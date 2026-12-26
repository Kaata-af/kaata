package auth

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/mail"
)

// Ways to sign in, managed by the account's owner (docs/kaata-accounts.md
// §6.15). A session is enough to use the account, but not to hand it to
// someone else: a change that could do that needs a recent sign-in or a
// confirmation, so a phone or browser left open cannot be turned into a way in.

// confirmWindow is how long a sign-in or a confirmation opens those changes.
const confirmWindow = 10 * time.Minute

const purposeConfirm = "confirm"

// How an account can confirm, for ConfirmRequiredError.Methods.
const (
	confirmByPassword      = "password"
	confirmByEmail         = "email"
	confirmByAuthenticator = "authenticator"
)

var (
	// ErrIdentityInUse: this Google or Apple account opens another Kaata
	// account that has something in it.
	ErrIdentityInUse = errors.New("this sign-in already opens another account")
	// ErrProviderConnected: the account has another Google or Apple account.
	ErrProviderConnected = errors.New("another account of this provider is connected")
	// ErrSessionMethod: a way to sign in is removed only from a session that
	// came in another way, which proves that the other one works.
	ErrSessionMethod = errors.New("sign in another way before removing this one")
	// ErrConfirmUnavailable: no password and no address to mail a code to. A
	// new sign-in confirms too.
	ErrConfirmUnavailable = errors.New("this account confirms by signing in again")
)

// ConfirmRequiredError: the sign-in is too old for this change (403
// confirm_required). Methods may be empty; Email is masked.
type ConfirmRequiredError struct {
	Methods []string
	Email   string
}

func (e *ConfirmRequiredError) Error() string { return "confirm it is you first" }

// ---------- confirming ----------

// confirmAddress is where a confirmation code or a security notice goes: the
// account's own verified address, else that of one of its ways to sign in. "" when
// none can receive mail (an Apple relay address, for example).
func confirmAddress(ctx context.Context, q queryRower, accountID string) (email, key string, hasPassword bool, err error) {
	var addresses []string
	if err := q.QueryRow(ctx, `
		SELECT ARRAY(SELECT address FROM (
		           SELECT a.email AS address, 0 AS place WHERE a.email_verified
		           UNION ALL
		           SELECT i.email, CASE i.provider WHEN 'email' THEN 1 ELSE 2 END
		             FROM account_identities i WHERE i.account_id = a.id
		       ) known WHERE COALESCE(address, '') <> '' ORDER BY place, address),
		       EXISTS (SELECT 1 FROM account_passwords p WHERE p.account_id = a.id)
		FROM accounts a WHERE a.id = $1::uuid
	`, accountID).Scan(&addresses, &hasPassword); err != nil {
		return "", "", false, fmt.Errorf("read confirmation address: %w", err)
	}
	for _, address := range addresses {
		if email, key, err := parseAccountEmail(address); err == nil {
			return email, key, hasPassword, nil
		}
	}
	return "", "", hasPassword, nil
}

// noticeToOwner queues a security notice to the address that can receive one.
func (s *Service) noticeToOwner(ctx context.Context, tx pgx.Tx, accountID string, kind mail.Kind, lang string) error {
	to, _, _, err := confirmAddress(ctx, tx, accountID)
	if err != nil || to == "" {
		return err
	}
	return s.enqueueNotice(ctx, tx, kind, lang, to)
}

// requireConfirmed passes a session that signed in or confirmed within
// confirmWindow, and tells any other one how it can confirm.
func (s *Service) requireConfirmed(ctx context.Context, q queryRower, claims *SessionClaims) error {
	fresh, err := sessionConfirmed(ctx, q, claims)
	if err != nil || fresh {
		return err
	}
	if on, err := mfaOn(ctx, q, claims.AccountID); err != nil {
		return err
	} else if on {
		return &ConfirmRequiredError{Methods: []string{confirmByAuthenticator}}
	}
	email, _, hasPassword, err := confirmAddress(ctx, q, claims.AccountID)
	if err != nil {
		return err
	}
	refusal := &ConfirmRequiredError{Methods: []string{}}
	if hasPassword {
		refusal.Methods = append(refusal.Methods, confirmByPassword)
	}
	if email != "" && s.outbox.Enabled() {
		refusal.Methods = append(refusal.Methods, confirmByEmail)
		refusal.Email = mail.MaskAddress(email)
	}
	return refusal
}

// requireOwner guards what could shut the owner out for good: another way to sign
// in, and two-step verification. A password may be known to someone else, so a
// session that came in with one confirms with a code from the mailbox. With
// two-step verification on, that session has already shown more than the password.
func (s *Service) requireOwner(ctx context.Context, q queryRower, claims *SessionClaims) error {
	refusal := s.requireConfirmed(ctx, q, claims)
	var ask *ConfirmRequiredError
	if claims.Provider != ProviderEmail || !s.outbox.Enabled() || (refusal != nil && !errors.As(refusal, &ask)) {
		return refusal
	}
	on, err := mfaOn(ctx, q, claims.AccountID)
	if err != nil {
		return err
	}
	email, _, _, err := confirmAddress(ctx, q, claims.AccountID)
	if err != nil {
		return err
	}
	if on || email == "" {
		return refusal
	}
	if refusal == nil {
		// Signing up and a new password take a mailed code as well.
		var mailed bool
		if err := q.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM email_codes
			                WHERE account_id = $1::uuid AND consumed_by_install = $2::uuid
			                  AND consumed_at > NOW() - make_interval(secs => $3))
		`, claims.AccountID, claims.InstallID, confirmWindow.Seconds()).Scan(&mailed); err != nil {
			return fmt.Errorf("read mailed confirmation: %w", err)
		}
		if mailed {
			return nil
		}
	}
	return &ConfirmRequiredError{Methods: []string{confirmByEmail}, Email: mail.MaskAddress(email)}
}

func sessionConfirmed(ctx context.Context, q queryRower, claims *SessionClaims) (bool, error) {
	var fresh bool
	err := q.QueryRow(ctx, `
		SELECT GREATEST(last_used_at, confirmed_at) > NOW() - make_interval(secs => $5)
		FROM auth_credentials
		WHERE install_id = $1::uuid AND provider = $2 AND account_id = $3::uuid AND session_epoch = $4
		  AND revoked_at IS NULL
	`, claims.InstallID, claims.Provider, claims.AccountID, claims.Epoch, confirmWindow.Seconds()).Scan(&fresh)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrSessionRevoked
	}
	if err != nil {
		return false, fmt.Errorf("read session confirmation: %w", err)
	}
	return fresh, nil
}

// confirmNamedAddress guards a first password whose address the user names
// because the account's own cannot receive mail: that address becomes a way in,
// so it needs what any new way in needs. Phone apps from before the Security
// page cannot ask for a confirmation; a phone that can says so.
func (s *Service) confirmNamedAddress(ctx context.Context, claims *SessionClaims, canAsk bool) error {
	var stored string
	var browser bool
	if err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(a.email, ''),
		       EXISTS (SELECT 1 FROM installs i WHERE i.install_id = $2::uuid AND i.platform = 'web')
		FROM accounts a WHERE a.id = $1::uuid
	`, claims.AccountID, claims.InstallID).Scan(&stored, &browser); err != nil {
		return fmt.Errorf("read account address: %w", err)
	}
	if _, _, own, err := setupAddress(ctx, s.pool, claims.AccountID, stored); err != nil || own {
		return err
	}
	if !browser && !canAsk {
		return nil
	}
	return s.requireConfirmed(ctx, s.pool, claims)
}

func markConfirmed(ctx context.Context, q execQuerier, claims *SessionClaims) error {
	tag, err := q.Exec(ctx, `
		UPDATE auth_credentials SET confirmed_at = NOW()
		WHERE install_id = $1::uuid AND provider = $2 AND account_id = $3::uuid AND session_epoch = $4
		  AND revoked_at IS NULL
	`, claims.InstallID, claims.Provider, claims.AccountID, claims.Epoch)
	if err != nil {
		return fmt.Errorf("confirm session: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return ErrSessionRevoked
	}
	return nil
}

// Confirm opens the changes that need a recent sign-in for confirmWindow. Two-step
// verification takes its own code; without it, the password or a mailed one.
func (s *Service) Confirm(ctx context.Context, claims *SessionClaims, password, mailedCode, mfaCode string) error {
	on, err := mfaOn(ctx, s.pool, claims.AccountID)
	switch {
	case err != nil:
		return err
	case on:
		return s.confirmWithSecondStep(ctx, claims, mfaCode)
	case password != "":
		return s.confirmWithPassword(ctx, claims, password)
	default:
		return s.confirmWithCode(ctx, claims, mailedCode)
	}
}

// ConfirmStart mails a confirmation code and returns the masked address it went
// to.
func (s *Service) ConfirmStart(ctx context.Context, claims *SessionClaims, lang string) (string, error) {
	if on, err := mfaOn(ctx, s.pool, claims.AccountID); err != nil {
		return "", err
	} else if on {
		return "", ErrMFARequired
	}
	email, key, _, err := confirmAddress(ctx, s.pool, claims.AccountID)
	if err != nil {
		return "", err
	}
	if email == "" {
		return "", ErrConfirmUnavailable
	}
	if err := s.requireMail(); err != nil {
		return "", err
	}
	if err := s.admitStart(ctx, "account:"+claims.AccountID, key, purposeConfirm); err != nil {
		return "", err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return "", fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return "", err
	}
	if err := s.issueCode(ctx, tx, purposeConfirm, email, key, &claims.AccountID, mail.KindConfirmCode, lang); err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", fmt.Errorf("commit confirmation start: %w", err)
	}
	s.outbox.Nudge()
	return mail.MaskAddress(email), nil
}

func (s *Service) confirmWithCode(ctx context.Context, claims *SessionClaims, rawCode string) error {
	code, err := normalizeCode(rawCode)
	if err != nil {
		return err
	}
	scope := codeScope{purpose: purposeConfirm, accountID: claims.AccountID}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return err
	}
	// The retry of a confirmation whose reply was lost.
	if row, err := s.replayedCode(ctx, scope, code, claims.InstallID); err != nil {
		return err
	} else if row != nil {
		if fresh, err := sessionConfirmed(ctx, tx, claims); err != nil || fresh {
			return err
		}
	}
	hit, err := s.matchCodeLocked(ctx, tx, scope, code)
	if errors.Is(err, errCodeMismatch) {
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit code failure: %w", err)
		}
		return ErrInvalidCode
	}
	if err != nil {
		return err
	}
	if err := consumeCode(ctx, tx, hit.id, claims.InstallID, claims.AccountID); err != nil {
		return err
	}
	if err := markConfirmed(ctx, tx, claims); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit confirmation: %w", err)
	}
	return nil
}

func (s *Service) confirmWithPassword(ctx context.Context, claims *SessionClaims, password string) error {
	throttle, err := s.admitAttempt(ctx, throttleConfirm, claims.AccountID, loginWindow, loginMaxAttempts)
	if err != nil {
		return err
	}
	var phc string
	err = s.pool.QueryRow(ctx, `SELECT password_hash FROM account_passwords WHERE account_id = $1::uuid`,
		claims.AccountID).Scan(&phc)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNoPassword
	}
	if err != nil {
		return fmt.Errorf("read password: %w", err)
	}
	ok, _, err := verifyPassword(ctx, canonicalizePassword(strings.TrimSpace(password)), phc)
	if err != nil {
		return err
	}
	if !ok {
		return ErrWrongPassword
	}
	if err := markConfirmed(ctx, s.pool, claims); err != nil {
		return err
	}
	if err := clearThrottle(ctx, s.pool, throttleConfirm, throttle); err != nil {
		log.Printf("auth/security: clearing a confirmation throttle failed: %v", err)
	}
	return nil
}

// ---------- connecting Google and Apple ----------

// identityOwner is the account a Google or Apple account opens, "" when none.
func identityOwner(ctx context.Context, q queryRower, provider, sub string) (string, error) {
	var owner string
	err := q.QueryRow(ctx, `
		SELECT account_id::text FROM account_identities WHERE provider = $1 AND provider_sub = $2
		UNION ALL
		SELECT id::text FROM accounts WHERE $1 = 'google' AND google_sub = $2
		LIMIT 1
	`, provider, sub).Scan(&owner)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", fmt.Errorf("read identity owner: %w", err)
	}
	return owner, nil
}

// unusedAccount says that nothing was ever recorded in an account, so giving it
// up loses nothing. It names what a new account gets by itself; anything else,
// also what a later version records, counts as use. The identity being moved
// must be its only way to sign in.
func unusedAccount(ctx context.Context, q queryRower, accountID string) (bool, error) {
	var unused bool
	err := q.QueryRow(ctx, `
		SELECT NOT EXISTS (SELECT 1 FROM accounts WHERE id = $1::uuid AND disabled_at IS NOT NULL)
		   AND (SELECT COUNT(*) FROM account_identities WHERE account_id = $1::uuid) <= 1
		   AND NOT EXISTS (SELECT 1 FROM account_passwords WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM account_mfa WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM tab_parties WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM account_friendships WHERE $1::uuid IN (account_low_id, account_high_id))
		   AND NOT EXISTS (SELECT 1 FROM web_pro_orders WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM web_pro_invoices WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM web_pro_receipts WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM web_pro_subscriptions WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM web_pro_manual_grants WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM web_pro_manual_payments WHERE account_id = $1::uuid)
		   AND NOT EXISTS (SELECT 1 FROM kaata_store_customers WHERE account_id = $1::uuid)
		   AND NOT EXISTS (
		       SELECT 1 FROM vault_members m JOIN vaults v ON v.vault_id = m.vault_id
		        WHERE m.account_id = $1::uuid AND v.owner_account_id <> $1::uuid)
		   AND NOT EXISTS (
		       SELECT 1 FROM vaults v WHERE v.owner_account_id = $1::uuid AND (
		           EXISTS (SELECT 1 FROM vault_members m
		                    WHERE m.vault_id = v.vault_id AND m.account_id IS DISTINCT FROM $1::uuid)
		        OR EXISTS (SELECT 1 FROM events e WHERE e.vault_id = v.vault_id AND e.event_type NOT IN
		                    ('account_bound', 'vault_member_added', 'vault_device_added', 'vault_setting_set',
		                     'shop_profile_updated'))
		        OR EXISTS (SELECT 1 FROM book_transactions b WHERE b.vault_id = v.vault_id)
		        OR EXISTS (SELECT 1 FROM book_hawalas b WHERE b.vault_id = v.vault_id)
		        OR EXISTS (SELECT 1 FROM cashbook_records b WHERE b.vault_id = v.vault_id)
		        OR EXISTS (SELECT 1 FROM inventory_records b WHERE b.vault_id = v.vault_id)))
	`, accountID).Scan(&unused)
	if err != nil {
		return false, fmt.Errorf("read account use: %w", err)
	}
	return unused, nil
}

// connectIdentity adds a Google or Apple account to the signed-in account. It
// returns the installs whose session it ended: when the Google or Apple account
// had opened an empty Kaata account by mistake, that one is given up for this.
//
// An address that is already the account's own needs no confirmation: signing
// in with it would open this account anyway (resolveOrCreateAccount, 2.5).
func (s *Service) connectIdentity(ctx context.Context, claims *SessionClaims, proof providerProof, lang string) (string, []string, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return "", nil, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	other, err := identityOwner(ctx, tx, proof.provider, proof.sub)
	if err != nil {
		return "", nil, err
	}
	// Both accounts, always in the same order.
	accounts := []string{claims.AccountID}
	if other != "" && other != claims.AccountID {
		accounts = append(accounts, other)
	}
	if _, err := tx.Exec(ctx, `SELECT id FROM accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, accounts); err != nil {
		return "", nil, fmt.Errorf("lock accounts: %w", err)
	}
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return "", nil, err
	}
	owner, err := identityOwner(ctx, tx, proof.provider, proof.sub)
	if err != nil {
		return "", nil, err
	}
	if owner != "" && !slices.Contains(accounts, owner) {
		return "", nil, ErrIdentityInUse
	}
	var connected string
	err = tx.QueryRow(ctx, `
		SELECT provider_sub FROM account_identities WHERE account_id = $1::uuid AND provider = $2
	`, claims.AccountID, proof.provider).Scan(&connected)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", nil, fmt.Errorf("read connected identity: %w", err)
	}
	if connected != "" && connected != proof.sub {
		return "", nil, ErrProviderConnected
	}
	if connected == proof.sub {
		return "", nil, nil // the retry of a request whose reply was lost
	}
	own, err := accountAddress(ctx, tx, claims.AccountID, proof)
	if err != nil {
		return "", nil, err
	}
	if !own {
		if err := s.requireOwner(ctx, tx, claims); err != nil {
			return "", nil, err
		}
	}

	// The address the account had before this, so whoever adds their own Google or
	// Apple account cannot get the notice instead of the owner.
	noticeTo, _, _, err := confirmAddress(ctx, tx, claims.AccountID)
	if err != nil {
		return "", nil, err
	}

	var ended []string
	if owner != "" && owner != claims.AccountID {
		unused, err := unusedAccount(ctx, tx, owner)
		if err != nil {
			return "", nil, err
		}
		if !unused {
			return "", nil, ErrIdentityInUse
		}
		if ended, err = giveUpIdentity(ctx, tx, owner, proof); err != nil {
			return "", nil, err
		}
	}
	var email any
	if proof.emailVerified && proof.email != "" {
		email = proof.email
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO account_identities (account_id, provider, provider_sub, email, verified_at, created_at)
		VALUES ($1::uuid, $2, $3, $4, NOW(), NOW())
	`, claims.AccountID, proof.provider, proof.sub, email); err != nil {
		if isUniqueViolation(err) {
			return "", nil, ErrIdentityInUse
		}
		return "", nil, fmt.Errorf("connect identity: %w", err)
	}
	// google_sub: the dual write of resolveOrCreateAccount. The profile only
	// fills what the account does not have yet.
	profile := proof.profile()
	if _, err := tx.Exec(ctx, `
		UPDATE accounts SET
		    google_sub       = CASE WHEN $2 = 'google' THEN $3 ELSE google_sub END,
		    email            = CASE WHEN email = '' AND $6 THEN $4 ELSE email END,
		    email_normalized = CASE WHEN email = '' AND $6 THEN $5 ELSE email_normalized END,
		    email_verified   = email_verified OR (email = '' AND $6),
		    name             = COALESCE(NULLIF(name, ''), NULLIF($7, '')),
		    picture_url      = COALESCE(NULLIF(picture_url, ''), NULLIF($8, ''))
		WHERE id = $1::uuid
	`, claims.AccountID, proof.provider, proof.sub, profile.Email, profile.EmailNormalized,
		profile.EmailVerified && profile.Email != "", profile.Name, profile.PictureURL); err != nil {
		return "", nil, fmt.Errorf("fill account profile: %w", err)
	}
	kind := mail.KindGoogleConnected
	if proof.provider == ProviderApple {
		kind = mail.KindAppleConnected
	}
	if noticeTo != "" {
		if err := s.enqueueNotice(ctx, tx, kind, lang, noticeTo); err != nil {
			return "", nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return "", nil, fmt.Errorf("commit connect: %w", err)
	}
	s.outbox.Nudge()
	return owner, ended, nil
}

// accountAddress says that a proof's verified address is the account's own.
func accountAddress(ctx context.Context, q queryRower, accountID string, proof providerProof) (bool, error) {
	if !proof.emailVerified || proof.email == "" {
		return false, nil
	}
	var own bool
	if err := q.QueryRow(ctx, `
		SELECT COALESCE(email_verified AND kaata_email_key(email) = kaata_email_key($2), FALSE)
		FROM accounts WHERE id = $1::uuid
	`, accountID, proof.email).Scan(&own); err != nil {
		return false, fmt.Errorf("compare account address: %w", err)
	}
	return own, nil
}

// giveUpIdentity takes a Google or Apple account off an unused Kaata account and
// signs that one out everywhere. It also lets go of its username and address: a
// later sign-in would find it by the address again (resolveOrCreateAccount).
func giveUpIdentity(ctx context.Context, tx pgx.Tx, accountID string, proof providerProof) ([]string, error) {
	if _, err := tx.Exec(ctx, `DELETE FROM account_identities WHERE provider = $1 AND provider_sub = $2`,
		proof.provider, proof.sub); err != nil {
		return nil, fmt.Errorf("release identity: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE accounts SET google_sub = NULL, username = NULL, email = '', email_normalized = NULL, email_verified = FALSE
		WHERE id = $1::uuid
	`, accountID); err != nil {
		return nil, fmt.Errorf("release unused account: %w", err)
	}
	return endSessions(ctx, tx, `account_id = $1::uuid`, accountID)
}

// endSessions deletes credentials and returns the installs they were on.
func endSessions(ctx context.Context, tx pgx.Tx, where string, args ...any) ([]string, error) {
	rows, err := tx.Query(ctx, `DELETE FROM auth_credentials WHERE `+where+` RETURNING install_id::text`, args...)
	if err != nil {
		return nil, fmt.Errorf("end sessions: %w", err)
	}
	ended, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("end sessions: %w", err)
	}
	return ended, nil
}

// disconnectIdentity removes a Google or Apple account and ends the sessions
// that signed in with it, which it returns. The caller's own session must have
// signed in another way that the account still has: that proves the other way
// works, and the last one can never be removed.
func (s *Service) disconnectIdentity(ctx context.Context, claims *SessionClaims, provider, lang string) ([]string, error) {
	if claims.Provider == provider {
		return nil, ErrSessionMethod
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return nil, err
	}
	var other bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM account_identities WHERE account_id = $1::uuid AND provider = $2)
	`, claims.AccountID, claims.Provider).Scan(&other); err != nil {
		return nil, fmt.Errorf("read session identity: %w", err)
	}
	if !other {
		return nil, ErrSessionMethod
	}
	if err := s.requireConfirmed(ctx, tx, claims); err != nil {
		return nil, err
	}
	// The address the account has now: it may change below.
	noticeTo, _, _, err := confirmAddress(ctx, tx, claims.AccountID)
	if err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, `DELETE FROM account_identities WHERE account_id = $1::uuid AND provider = $2`,
		claims.AccountID, provider)
	if err != nil {
		return nil, fmt.Errorf("disconnect identity: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, nil // already done
	}
	kind := mail.KindGoogleDisconnected
	if provider == ProviderApple {
		kind = mail.KindAppleDisconnected
	}
	if noticeTo != "" {
		if err := s.enqueueNotice(ctx, tx, kind, lang, noticeTo); err != nil {
			return nil, err
		}
	}
	if provider == ProviderGoogle {
		if _, err := tx.Exec(ctx, `UPDATE accounts SET google_sub = NULL WHERE id = $1::uuid`, claims.AccountID); err != nil {
			return nil, fmt.Errorf("release google_sub: %w", err)
		}
	}
	if err := settleAccountEmail(ctx, tx, claims.AccountID); err != nil {
		return nil, err
	}
	ended, err := endSessions(ctx, tx, `account_id = $1::uuid AND provider = $2`, claims.AccountID, provider)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit disconnect: %w", err)
	}
	s.outbox.Nudge()
	return ended, nil
}

// settleAccountEmail runs after a way to sign in was removed. The account's
// address opens it to whoever proves that address (resolveOrCreateAccount, 2.5),
// so it must belong to a way to sign in that is left: the removed one would
// otherwise find its way back in. Codes on their way to the old address end too.
// An identity whose address is not known yet may be the owner of the current
// one, so nothing changes then.
func settleAccountEmail(ctx context.Context, tx pgx.Tx, accountID string) error {
	if _, err := tx.Exec(ctx, `UPDATE email_codes SET consumed_at = NOW() WHERE account_id = $1::uuid AND consumed_at IS NULL`,
		accountID); err != nil {
		return fmt.Errorf("end codes: %w", err)
	}
	var kept bool
	var next string
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM account_identities i WHERE i.account_id = a.id
		                AND (i.email IS NULL OR kaata_email_key(i.email) = kaata_email_key(a.email))),
		       COALESCE((SELECT i.email FROM account_identities i WHERE i.account_id = a.id AND i.email IS NOT NULL
		                  ORDER BY i.provider = 'email' DESC, i.verified_at DESC LIMIT 1), '')
		FROM accounts a WHERE a.id = $1::uuid
	`, accountID).Scan(&kept, &next); err != nil {
		return fmt.Errorf("read remaining addresses: %w", err)
	}
	if kept {
		return nil
	}
	if _, err := tx.Exec(ctx, `
		UPDATE accounts SET email = $2, email_normalized = NULLIF($3, ''), email_verified = $2 <> '' WHERE id = $1::uuid
	`, accountID, next, normalizeEmail(next)); err != nil {
		return fmt.Errorf("settle account email: %w", err)
	}
	return nil
}

// signInMethod is one way to sign in, as the account's owner sees it.
type signInMethod struct {
	Provider string `json:"provider"`
	Email    string `json:"email,omitempty"`
}

func signInMethods(ctx context.Context, q rowsQuerier, accountID string) ([]signInMethod, error) {
	rows, err := q.Query(ctx, `
		SELECT provider, COALESCE(email, '') FROM account_identities
		WHERE account_id = $1::uuid AND provider IN ('google', 'apple', 'email')
		ORDER BY provider
	`, accountID)
	if err != nil {
		return nil, fmt.Errorf("read sign-in methods: %w", err)
	}
	methods, err := pgx.CollectRows(rows, pgx.RowToStructByPos[signInMethod])
	if err != nil {
		return nil, fmt.Errorf("read sign-in methods: %w", err)
	}
	return methods, nil
}
