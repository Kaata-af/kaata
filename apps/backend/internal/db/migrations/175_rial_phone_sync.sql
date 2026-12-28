-- A pull request proves only the cursor the phone already holds.
-- Never advance this to the last row we merely attempted to send.
SET LOCAL lock_timeout = '250ms';

CREATE TABLE rial_phone_sync (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES installs(install_id) ON DELETE CASCADE,
  through_seq bigint NOT NULL CHECK (through_seq >= 0),
  pending boolean NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vault_id,account_id,device_id)
);
