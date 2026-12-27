-- A direct edit can be retried after an offline timeout, later edits or
-- closure. Bind its identity to the exact original, party and terms forever.
SET LOCAL lock_timeout = '250ms';
CREATE TABLE tab_direct_changes (
  id uuid PRIMARY KEY,
  tab_id uuid NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
  entry_id uuid NOT NULL UNIQUE REFERENCES tab_entries(id) ON DELETE CASCADE,
  actor_account_id uuid NOT NULL,
  actor_party text NOT NULL CHECK (actor_party IN ('a','b')),
  expected_rev bigint NOT NULL CHECK (expected_rev>0),
  replacement jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tab_direct_changes_book ON tab_direct_changes(tab_id);
