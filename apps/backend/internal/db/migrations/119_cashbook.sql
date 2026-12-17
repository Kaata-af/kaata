-- An itemized sale stays a single transaction, including a sale paid in part.
-- Existing rows have no evidence of payment method and remain unclassified.
ALTER TABLE book_transactions
  ADD COLUMN payment_method text CHECK (payment_method IN ('cash','bank','other')),
  ADD COLUMN bill jsonb CHECK (bill IS NULL OR (kind='sale' AND jsonb_typeof(bill)='object'));

-- Counts and private classifications have their own revision order. They
-- never create transactions or modify a customer's signed or shared tally.
-- Day IDs are currency + ISO date. The other IDs refer to source entries.
CREATE TABLE cashbook_records (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  kind text NOT NULL CHECK (kind IN ('day','private','shared')),
  id text NOT NULL,
  base_revision bigint NOT NULL CHECK (base_revision >= 0 AND base_revision < revision),
  mutation_id uuid NOT NULL,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object'),
  is_current boolean NOT NULL DEFAULT true,
  PRIMARY KEY (vault_id, revision),
  UNIQUE (vault_id, mutation_id)
);
CREATE UNIQUE INDEX cashbook_current ON cashbook_records (vault_id,kind,id) WHERE is_current;
CREATE INDEX cashbook_actor ON cashbook_records (account_id);
