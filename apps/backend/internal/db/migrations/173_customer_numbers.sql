-- Only new writers verify the signature and author of a customer number.
-- Leave old events and concurrent old-server inserts unmarked. No backfill.
SET LOCAL lock_timeout = '250ms';
ALTER TABLE events ADD COLUMN customer_number_verified boolean;
