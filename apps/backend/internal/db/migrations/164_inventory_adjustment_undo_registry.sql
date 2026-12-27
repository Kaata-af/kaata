SET LOCAL lock_timeout = '250ms';

-- A pre-release database may have applied the original 161. Its index
-- already identifies linked rows. Keep that column and copy its links into
-- the registry without taking a write lock on inventory history.
CREATE TABLE IF NOT EXISTS inventory_adjustment_undos (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  original_id uuid NOT NULL,
  reversal_id uuid NOT NULL,
  CHECK (original_id <> reversal_id),
  PRIMARY KEY (vault_id, original_id),
  UNIQUE (vault_id, reversal_id)
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'inventory_records'::regclass AND attname = 'undoes_adjustment_id' AND NOT attisdropped
  ) THEN
    INSERT INTO inventory_adjustment_undos (vault_id, original_id, reversal_id)
      SELECT vault_id, undoes_adjustment_id, id FROM inventory_records
      WHERE undoes_adjustment_id IS NOT NULL
      ON CONFLICT DO NOTHING;
  END IF;
END;
$$;
