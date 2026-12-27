-- A shown row is a tombstone against delayed retries from an offline device.
-- No membership, tab or ledger mutation is needed for a personal list choice.
SET LOCAL lock_timeout = '250ms';
CREATE TABLE shared_customer_list_preferences (
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    vault_id UUID NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
    relationship_id UUID NOT NULL,
    hidden BOOLEAN NOT NULL,
    changed_at_ms BIGINT NOT NULL CHECK (changed_at_ms > 0),
    mutation_id UUID NOT NULL,
    PRIMARY KEY (account_id, vault_id, relationship_id)
);
CREATE INDEX shared_customer_preferences_vault ON shared_customer_list_preferences(vault_id);
