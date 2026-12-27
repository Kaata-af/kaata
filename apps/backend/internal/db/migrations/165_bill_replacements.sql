SET LOCAL lock_timeout = '250ms';

-- This registry has no existing book rows to scan. Keep the claim even
-- after deletion, so a delayed create cannot count the same source twice.
CREATE TABLE bill_replacements (
    vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    source_revision bigint NOT NULL CHECK (source_revision > 0),
    source_mutation_id uuid NOT NULL,
    replacement_id uuid NOT NULL,
    replacement_mutation_id uuid NOT NULL,
    account_id uuid NOT NULL,
    CHECK (source_id <> replacement_id),
    PRIMARY KEY (vault_id, source_id, source_revision),
    UNIQUE (vault_id, replacement_id)
);
