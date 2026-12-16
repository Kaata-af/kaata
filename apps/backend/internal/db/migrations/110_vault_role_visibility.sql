-- Existing definitions and unassigned seats retain their current access.
ALTER TABLE vault_custom_roles
  ADD COLUMN own_entries_only boolean NOT NULL DEFAULT false,
  ADD COLUMN hide_totals boolean NOT NULL DEFAULT false,
  ADD COLUMN hide_members boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT vault_visibility_scope CHECK (
    NOT (own_entries_only OR hide_totals OR hide_members) OR
    (base_role IN ('clerk','viewer') AND (NOT own_entries_only OR hide_totals)
     AND permissions <@ ARRAY['entry.create','person.add']::text[])
  );

-- A pending invite is not a membership. Transfer the selection to the
-- accepted seat atomically, after the existing clear-on-seat-change trigger.
ALTER TABLE vault_members ADD COLUMN invite_custom_role_id uuid,
  ADD CONSTRAINT invite_custom_role_scope
    FOREIGN KEY (vault_id, invite_custom_role_id, role)
    REFERENCES vault_custom_roles(vault_id, id, base_role),
  ADD CONSTRAINT invite_custom_role_pending
    CHECK (invite_custom_role_id IS NULL OR accepted_at IS NULL);

CREATE FUNCTION apply_invited_custom_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.invite_custom_role_id IS NOT NULL THEN
    IF NEW.revoked_at IS NOT NULL THEN
      NEW.invite_custom_role_id := NULL;
    ELSIF OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL THEN
      NEW.custom_role_id := OLD.invite_custom_role_id;
      NEW.invite_custom_role_id := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER vault_members_apply_invited_role
  BEFORE UPDATE OF accepted_at, revoked_at ON vault_members
  FOR EACH ROW EXECUTE FUNCTION apply_invited_custom_role();

-- This is a restriction predicate, never an authorization grant. A party
-- with no vault or account binding must not match another member's seat.
CREATE FUNCTION vault_limited(book uuid, actor uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM vault_members m JOIN vault_custom_roles r
      ON r.id=m.custom_role_id AND r.vault_id=m.vault_id
    WHERE m.vault_id=book AND m.account_id=actor
      AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
      AND (r.own_entries_only OR r.hide_totals OR r.hide_members)
  )
$$;
