-- Preserve the author's void history across offline pulls without sending
-- pre-join mistakes to the later participant. No backfill or table rewrite.
SET LOCAL lock_timeout = '250ms';
ALTER TABLE tab_entries ADD COLUMN invitation_private boolean;
