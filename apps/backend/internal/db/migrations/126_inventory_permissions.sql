-- Existing members keep their previous personal-Gold access. A new seat needs
-- an explicit grant; a catalogue always belongs to the Kaata where it was saved.
ALTER TABLE vault_members ADD COLUMN inventory_access TEXT
    CHECK (inventory_access IN ('hidden', 'view', 'use', 'manage'));
ALTER TABLE vault_members ALTER COLUMN inventory_access SET DEFAULT 'hidden';

CREATE FUNCTION reset_inventory_permission() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.vault_id IS DISTINCT FROM OLD.vault_id
     OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
     OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
     OR (NEW.role IS DISTINCT FROM OLD.role AND (NEW.role='owner' OR OLD.role='owner')) THEN
    NEW.inventory_access := 'hidden';
  ELSIF NEW.role IS DISTINCT FROM OLD.role AND NEW.role='viewer'
        AND NEW.inventory_access IN ('use', 'manage') THEN
    NEW.inventory_access := 'view';
  ELSIF NEW.role IS DISTINCT FROM OLD.role AND NEW.role='clerk' AND NEW.inventory_access='manage' THEN
    NEW.inventory_access := 'use';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reset_inventory_permission
  BEFORE UPDATE OF account_id, vault_id, accepted_at, revoked_at, role ON vault_members
  FOR EACH ROW EXECUTE FUNCTION reset_inventory_permission();
