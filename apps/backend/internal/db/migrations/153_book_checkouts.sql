-- A checkout can be retried using its original revisions after individual sale edits.
CREATE INDEX book_transactions_checkout ON book_transactions (vault_id, (bill->>'checkout_id'))
  WHERE base_revision = 0 AND bill ? 'checkout_id';
