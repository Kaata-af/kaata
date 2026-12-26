CREATE TABLE browser_handoffs (
  code_hash BYTEA PRIMARY KEY CHECK (octet_length(code_hash) = 32),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source_install_id UUID NOT NULL UNIQUE REFERENCES installs(install_id) ON DELETE CASCADE,
  source_provider TEXT NOT NULL,
  source_provider_sub TEXT NOT NULL,
  source_epoch BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX browser_handoffs_account ON browser_handoffs (account_id);
