-- Public capabilities belong to the book, not the publishing member.
-- The active 192-bit value is the address, independent of login credentials.
SET LOCAL lock_timeout = '250ms';
CREATE TABLE live_links (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind = 'customer'),
  subject_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  nonce bytea UNIQUE CHECK (octet_length(nonce) = 24),
  show_notes boolean NOT NULL DEFAULT false,
  generation bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (vault_id, kind, subject_id)
);

-- A lost reply may be retried even after a different device has changed the
-- link. Keep receipts without retaining any old capability.
CREATE TABLE live_link_requests (
  vault_id uuid NOT NULL,
  kind text NOT NULL,
  subject_id uuid NOT NULL,
  request_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('create','renew','off','notes_on','notes_off')),
  generation bigint NOT NULL,
  PRIMARY KEY (vault_id, kind, subject_id, request_id),
  FOREIGN KEY (vault_id, kind, subject_id)
    REFERENCES live_links(vault_id, kind, subject_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX live_link_active_customer ON live_links(vault_id,customer_id)
  WHERE kind='customer' AND nonce IS NOT NULL;
CREATE INDEX live_link_redactions ON events(vault_id, redacted_at DESC)
  WHERE redacted_at IS NOT NULL;
