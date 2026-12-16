-- Transfer legs remain ordinary signed tallies for old readers. The sync
-- transaction admits both sides together while holding the book's write lock.
CREATE UNIQUE INDEX events_transfer_side ON events
  (vault_id, (payload->>'transfer_id'), (payload->>'transfer_side'))
  WHERE event_type='entry_created' AND payload ? 'transfer_id';
