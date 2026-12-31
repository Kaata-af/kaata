-- The update alert has a translated title and button in the app, but its line
-- of text comes from here. release_notes stays the English text, and stands in
-- for a language that has none.
SET LOCAL lock_timeout = '250ms';
ALTER TABLE app_releases
  ADD COLUMN release_notes_fa TEXT,
  ADD COLUMN release_notes_ps TEXT;
