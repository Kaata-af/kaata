-- Publishing an account's activity history is a separate choice from being discoverable.
ALTER TABLE accounts ADD COLUMN activity_calendar_public BOOLEAN NOT NULL DEFAULT FALSE;

-- Profile reads select one author and one year. Exclude unsourced and derived
-- rows from the indexes as well as the public summary.
CREATE INDEX events_profile_activity ON events (signed_actor_account_id, server_received_at)
  WHERE account_id = signed_actor_account_id AND redacted_at IS NULL
    AND event_type IN ('entry_created', 'entry_amended', 'person_added');
CREATE INDEX book_transactions_profile_activity ON book_transactions (account_id, recorded_at)
  WHERE account_id IS NOT NULL AND NOT deleted;
CREATE INDEX inventory_profile_activity ON inventory_records (account_id, recorded_at)
  WHERE account_id IS NOT NULL AND kind IN ('product', 'adjustment');
CREATE INDEX cashbook_profile_activity ON cashbook_records (account_id, recorded_at)
  WHERE account_id IS NOT NULL AND kind IN ('day', 'exchange');
CREATE INDEX hawala_profile_activity ON book_hawala_history (account_id, recorded_at)
  WHERE account_id IS NOT NULL;
CREATE INDEX tab_entries_profile_activity ON tab_entries (author_account_id, created_at)
  WHERE kind = 'entry' AND author_account_id = author_evidence_account_id;
