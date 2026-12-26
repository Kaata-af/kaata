-- Ways to sign in that the owner manages (docs/kaata-accounts.md §6.15).
--
-- The verified address of each way to sign in: what Google or Apple asserted at
-- the last sign-in, or the address of the password. An account can now have a
-- Google and an Apple account with different addresses, so accounts.email, which
-- is one of them, no longer tells them apart. NULL means it is not known yet:
-- the next sign-in writes it.
ALTER TABLE account_identities ADD COLUMN email TEXT;

UPDATE account_identities ai SET email = p.login_email
  FROM account_passwords p
 WHERE ai.provider = 'email' AND p.account_id = ai.account_id;

UPDATE account_identities ai SET email = c.email
  FROM (SELECT DISTINCT ON (provider, provider_sub) provider, provider_sub, email
          FROM auth_credentials
         WHERE provider IN ('google', 'apple') AND COALESCE(email, '') <> ''
         ORDER BY provider, provider_sub, last_used_at DESC) c
 WHERE ai.provider = c.provider AND ai.provider_sub = c.provider_sub;

-- With nothing else to sign in with, the account's address came from here.
UPDATE account_identities ai SET email = a.email
  FROM accounts a
 WHERE a.id = ai.account_id AND ai.email IS NULL AND ai.provider IN ('google', 'apple')
   AND a.email_verified AND a.email <> ''
   AND NOT EXISTS (SELECT 1 FROM account_identities other
                    WHERE other.account_id = ai.account_id
                      AND (other.provider, other.provider_sub) <> (ai.provider, ai.provider_sub));

-- An address belongs to an account through any of its ways to sign in.
CREATE INDEX account_identities_email_key_idx ON account_identities (kaata_email_key(email));

-- When this session last proved that its owner is there: a password or a mailed
-- code. Together with the sign-in itself (last_used_at) it opens the changes
-- that could hand the account to someone else for a few minutes.
ALTER TABLE auth_credentials ADD COLUMN confirmed_at TIMESTAMPTZ;

ALTER TABLE email_codes DROP CONSTRAINT email_codes_purpose_check;
ALTER TABLE email_codes ADD CONSTRAINT email_codes_purpose_check
  CHECK (purpose IN ('signup', 'reset', 'setup', 'confirm'));
