-- A sale or purchase does not change a customer's debt. Keep these changes
-- out of the signed tally stream and of all public and shared statements.
-- Each revision records the account that submitted it. Deleting a former
-- employee's account must not erase transactions from a surviving business.
CREATE TABLE book_transactions (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  id uuid NOT NULL,
  base_revision bigint NOT NULL CHECK (base_revision >= 0 AND base_revision < revision),
  mutation_id uuid NOT NULL,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('sale','income','purchase','expense')),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 999999999999),
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
  occurred_on date NOT NULL CHECK (occurred_on BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  category text NOT NULL CHECK (char_length(category) <= 60),
  note text NOT NULL CHECK (char_length(note) <= 500),
  deleted boolean NOT NULL CHECK (NOT deleted OR base_revision > 0),
  is_current boolean NOT NULL DEFAULT true,
  PRIMARY KEY (vault_id, revision),
  UNIQUE (vault_id, mutation_id)
);

-- The latest revision (even a deletion) is all a replica needs. Replacing
-- it always moves it forward in the book's revision order.
CREATE UNIQUE INDEX book_transactions_current ON book_transactions (vault_id, id) WHERE is_current;
CREATE INDEX book_transactions_actor ON book_transactions (account_id);
