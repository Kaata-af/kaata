-- Keep the original paid term on each verified checkout. Older orders have
-- no snapshot, and later renewals may have changed the account expiry.
ALTER TABLE web_pro_orders
  ADD COLUMN subscription_expires_at TIMESTAMPTZ
  CHECK (subscription_expires_at IS NULL OR status = 'paid');
