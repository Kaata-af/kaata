-- Transactions live outside the signed ledger. Only an owner may enable
-- them for an accepted seat. Existing seats start private, including admins.
ALTER TABLE vault_members ADD COLUMN can_access_transactions boolean NOT NULL DEFAULT false;

-- Some admission paths reuse a row. A grant must never follow a replacement
-- account, a re-invitation, or a former owner into their new membership.
CREATE FUNCTION clear_transaction_permission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.vault_id <> OLD.vault_id
     OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
     OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
     OR NEW.role='owner' OR OLD.role='owner' THEN
    NEW.can_access_transactions := false;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reset_transaction_permission
  BEFORE UPDATE OF account_id, vault_id, accepted_at, revoked_at, role ON vault_members
  FOR EACH ROW EXECUTE FUNCTION clear_transaction_permission();

-- A stock-only inventory refresh should not scan unrelated income and costs.
CREATE INDEX book_transactions_stock ON book_transactions (vault_id)
  WHERE is_current AND NOT deleted AND stock <> '[]'::jsonb;
