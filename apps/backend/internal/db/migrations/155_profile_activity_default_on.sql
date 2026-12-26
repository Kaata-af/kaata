-- New accounts share their calendar when profile discovery is enabled.
-- Preserve existing choices: the previous default and an explicit opt-out
-- were stored identically, so this migration must leave existing rows alone.
ALTER TABLE accounts ALTER COLUMN activity_calendar_public SET DEFAULT TRUE;
