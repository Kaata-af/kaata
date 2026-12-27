SET LOCAL lock_timeout = '250ms';

-- Reversals remain ordinary adjustments. Enforce one reversal on this new
-- registry so migration never locks or scans the inventory history table.
CREATE TABLE inventory_adjustment_undos (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  original_id uuid NOT NULL,
  reversal_id uuid NOT NULL,
  CHECK (original_id <> reversal_id),
  PRIMARY KEY (vault_id, original_id),
  UNIQUE (vault_id, reversal_id)
);
