-- Two-step verification (docs/kaata-accounts.md §6.16): signing in also takes a
-- code from an authenticator app, or one of the recovery codes.
CREATE TABLE account_mfa (
  account_id   UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  -- The authenticator's secret, sealed with a key derived from the server's own
  -- secret (which is not in the database) and bound to the account.
  secret       BYTEA NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- NULL while its owner is still setting it up: sign-in does not ask yet.
  enabled_at   TIMESTAMPTZ,
  -- The 30-second step of the newest code that was used, so each code works
  -- once, and the install that used it, so the retry of a request whose reply
  -- was lost still passes.
  last_step    BIGINT NOT NULL DEFAULT 0,
  last_install UUID
);

-- Only a keyed hash of each code is stored.
CREATE TABLE account_recovery_codes (
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code_hash       BYTEA NOT NULL,
  used_at         TIMESTAMPTZ,
  used_by_install UUID,
  PRIMARY KEY (account_id, code_hash)
);
