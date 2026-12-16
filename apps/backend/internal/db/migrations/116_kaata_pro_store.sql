-- Keep App Store/Play renewals and refunds independent of prepaid web time.
-- The provider gets a random billing ID, never the account's public directory ID.
CREATE TABLE kaata_store_customers (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  store TEXT CHECK (store IN ('app_store','play_store')),
  valid_until TIMESTAMPTZ,
  checkout_id UUID,
  checkout_until TIMESTAMPTZ,
  checked_ms BIGINT NOT NULL DEFAULT 0
);

-- Use the same membership definition for discovery and paid operations.
-- Web trial access never confers membership.
CREATE VIEW active_kaata_pro AS
  SELECT account_id, MAX(valid_until) AS valid_until FROM (
    SELECT account_id, valid_until FROM web_pro_subscriptions WHERE valid_until > NOW()
    UNION ALL
    SELECT account_id, expires_at FROM web_pro_manual_grants WHERE revoked_at IS NULL AND expires_at > NOW()
    UNION ALL
    SELECT account_id, valid_until FROM kaata_store_customers WHERE valid_until > NOW()
  ) AS active GROUP BY account_id;
