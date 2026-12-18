-- An invitation creation reply can be lost before the sender has a tab to
-- cancel. Reserve their exact request ID when they choose to keep it private.
CREATE TABLE abandoned_shared_invites (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  vault_id UUID NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  relationship_id UUID NOT NULL,
  request_id UUID NOT NULL,
  PRIMARY KEY (account_id, vault_id, relationship_id, request_id)
);

-- The same contact lock is held by old and new group creators. Enforce the
-- cancellation during a staggered API rollout, even on the older writer.
CREATE FUNCTION reject_abandoned_shared_invite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM abandoned_shared_invites
      WHERE account_id=NEW.a_account_id AND vault_id=NEW.a_vault_id
        AND relationship_id=NEW.a_relationship_id AND request_id=NEW.id) THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='shared invitation creation was abandoned';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER reject_abandoned_shared_invite BEFORE INSERT ON tab_groups
  FOR EACH ROW EXECUTE FUNCTION reject_abandoned_shared_invite();
