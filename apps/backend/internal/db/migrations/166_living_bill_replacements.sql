SET LOCAL lock_timeout = '250ms';

-- Keep each receipt even after deletion, but let the current source revision
-- be claimed again once its previous copy is gone. Never void an existing
-- sale during migration. The index build fails if draft installs already
-- contain competing living sales that still need a bookkeeping decision.
ALTER TABLE bill_replacements
    ADD COLUMN released boolean NOT NULL DEFAULT false,
    DROP CONSTRAINT bill_replacements_pkey,
    DROP CONSTRAINT bill_replacements_vault_id_replacement_id_key,
    ADD PRIMARY KEY (vault_id, replacement_id);

UPDATE bill_replacements r SET released = true
WHERE NOT EXISTS (
    SELECT 1 FROM book_transactions b
    WHERE b.vault_id = r.vault_id AND b.id = r.replacement_id AND b.is_current AND NOT b.deleted
);

CREATE UNIQUE INDEX bill_replacements_one_living
    ON bill_replacements (vault_id, source_id) WHERE NOT released;

-- All bill writers append a current revision, including an older server
-- that does not yet know about released claims. Release only the claim
-- whose replacement was deleted. The bill may also be the source of a chain.
CREATE FUNCTION release_deleted_bill_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE bill_replacements SET released = true
    WHERE vault_id = NEW.vault_id AND replacement_id = NEW.id AND NOT released;
    RETURN NEW;
END;
$$;

CREATE TRIGGER release_deleted_bill_replacement
    AFTER INSERT ON book_transactions FOR EACH ROW
    WHEN (NEW.is_current AND NEW.deleted AND NEW.bill IS NOT NULL)
    EXECUTE FUNCTION release_deleted_bill_replacement();
