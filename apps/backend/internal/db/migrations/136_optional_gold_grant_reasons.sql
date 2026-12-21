-- Keep existing notes. A revocation still needs its operation ID (086).
ALTER TABLE web_pro_manual_grants
  ALTER COLUMN reason DROP NOT NULL,
  DROP CONSTRAINT web_pro_manual_grants_check2, -- revoked_at vs revoke_reason
  ADD CONSTRAINT web_pro_manual_grants_revoke_note
    CHECK (revoke_reason IS NULL OR revoked_at IS NOT NULL);
