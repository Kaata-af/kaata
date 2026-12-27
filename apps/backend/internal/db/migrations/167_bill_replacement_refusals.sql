SET LOCAL lock_timeout = '250ms';

-- A phone can retry a lost conflict after the competing bill is deleted.
-- Reserve its rejected mutation separately from the live replacement slot.
CREATE TABLE bill_replacement_refusals (
    vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
    mutation_id uuid NOT NULL,
    replacement_id uuid NOT NULL,
    source_id uuid NOT NULL,
    source_revision bigint NOT NULL,
    source_mutation_id uuid NOT NULL,
    account_id uuid NOT NULL,
    code text NOT NULL CHECK (code IN ('bill_replacement_conflict', 'bill_replacement_source_alive', 'bill_replacement_source_changed')),
    related_id uuid,
    PRIMARY KEY (vault_id, mutation_id)
);
