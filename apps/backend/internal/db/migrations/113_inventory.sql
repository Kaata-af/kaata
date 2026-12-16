-- Count only the latest transaction or inventory revision for each source.
-- Keeping the lines in the transaction revision makes a sale and its stock
-- change atomic, including on retry, correction and deletion.
ALTER TABLE book_transactions ADD COLUMN stock jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(stock) = 'array' AND jsonb_array_length(stock) <= 50
         AND (kind IN ('sale','purchase') OR stock = '[]'::jsonb));

-- A sequence alone does not order commits. Every writer takes the clock row
-- AFTER locking its parent (if any). A concurrent tab void and an unrelated
-- stock correction must not let the next pull skip the first one's revision.
CREATE TABLE inventory_clocks (
  vault_id uuid PRIMARY KEY REFERENCES vaults(vault_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991)
);
CREATE FUNCTION next_inventory_revision(book uuid) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO inventory_clocks(vault_id,revision) VALUES(book,1)
  ON CONFLICT(vault_id) DO UPDATE SET revision=inventory_clocks.revision+1
  RETURNING revision
$$;

-- Product metadata, physical adjustments and private links to monetary
-- tallies live in this book only. Shared tabs never carry stock or prices.
-- Every edit retains the previous revision and its author for audit.
CREATE TABLE inventory_records (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  base_revision bigint NOT NULL CHECK (base_revision >= 0 AND base_revision < revision),
  mutation_id uuid NOT NULL,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('product','adjustment','private','shared')),
  id uuid NOT NULL,
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object'),
  is_current boolean NOT NULL DEFAULT true,
  PRIMARY KEY (vault_id,revision),
  UNIQUE (vault_id,mutation_id),
  CHECK (kind <> 'adjustment' OR base_revision=0),
  CHECK (kind NOT IN ('private','shared') OR
    (data->>'direction' IN ('in','out') AND jsonb_typeof(data->'voided')='boolean'
     AND jsonb_typeof(data->'stock')='array' AND jsonb_array_length(data->'stock') <= 50))
);
CREATE UNIQUE INDEX inventory_current ON inventory_records (vault_id,kind,id) WHERE is_current;
CREATE INDEX inventory_pull ON inventory_records (vault_id,revision) WHERE is_current;
CREATE INDEX inventory_actor ON inventory_records (account_id);
CREATE UNIQUE INDEX inventory_sku ON inventory_records (vault_id,lower(btrim(data->>'sku')))
  WHERE kind='product' AND is_current AND btrim(data->>'sku')<>'';
CREATE UNIQUE INDEX inventory_shared_source ON inventory_records (id)
  WHERE kind='shared' AND is_current;

-- Match the ledger's last-write-wins type field. Old clients may still
-- change a debt to a payment. Ignore out-of-order, losing corrections.
-- Match the existing credit lookup expressions so both branches can use
-- their partial indexes. This function also runs inside AFTER INSERT and
-- must see the event that caused the trigger.
CREATE FUNCTION inventory_private_direction(book uuid, entry_id uuid) RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT CASE entry_type WHEN 'debt' THEN 'out' WHEN 'payment' THEN 'in' END
    FROM (
      SELECT payload->>'type' AS entry_type, hlc_physical_ms,hlc_logical,hlc_device_id,server_seq
      FROM events
      WHERE vault_id=book AND redacted_at IS NULL
        AND event_type='entry_created' AND payload->>'entry_id'=entry_id::text
      UNION ALL
      SELECT payload #>> '{changes,type}', hlc_physical_ms,hlc_logical,hlc_device_id,server_seq
      FROM events
      WHERE vault_id=book AND redacted_at IS NULL AND event_type='entry_amended'
        AND COALESCE(local_target_id,target_id::text)=entry_id::text
        AND payload #>> '{changes,type}' IS NOT NULL
    ) AS effective
    ORDER BY hlc_physical_ms DESC,hlc_logical DESC,hlc_device_id DESC,server_seq
    LIMIT 1
$$;

-- The parent change and the new link revision are committed together, even
-- when an older phone deletes a tally, or the other party approves removal.
CREATE FUNCTION update_tally_inventory() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_link inventory_records%ROWTYPE;
  change jsonb := '{"voided":true}'::jsonb;
  direction text;
BEGIN
  IF TG_TABLE_NAME='events' THEN
    SELECT * INTO old_link FROM inventory_records
      WHERE vault_id=NEW.vault_id AND kind='private' AND id=NEW.target_id
        AND is_current AND data->>'voided'='false' FOR UPDATE;
    IF NOT FOUND THEN RETURN NEW; END IF;
    IF NEW.event_type='entry_amended' THEN
      direction := inventory_private_direction(NEW.vault_id,NEW.target_id);
      IF direction IS NULL OR direction=old_link.data->>'direction' THEN RETURN NEW; END IF;
      change := jsonb_build_object('direction',direction);
    END IF;
  ELSE
    SELECT * INTO old_link FROM inventory_records
      WHERE kind='shared' AND id=NEW.id AND is_current AND data->>'voided'='false' FOR UPDATE;
    IF NOT FOUND THEN RETURN NEW; END IF;
  END IF;
  UPDATE inventory_records SET is_current=false
    WHERE vault_id=old_link.vault_id AND revision=old_link.revision;
  INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,kind,id,data)
    VALUES(old_link.vault_id,next_inventory_revision(old_link.vault_id),old_link.revision,
           gen_random_uuid(),old_link.kind,old_link.id,old_link.data || change);
  RETURN NEW;
END;
$$;
CREATE TRIGGER update_private_inventory
  AFTER INSERT ON events FOR EACH ROW
  WHEN (NEW.redacted_at IS NULL AND (NEW.event_type='entry_deleted'
    OR (NEW.event_type='entry_amended' AND NEW.payload #>> '{changes,type}' IS NOT NULL)))
  EXECUTE FUNCTION update_tally_inventory();
CREATE TRIGGER update_shared_inventory
  AFTER UPDATE OF voided_by_entry_id,removal_state ON tab_entries FOR EACH ROW
  WHEN (NEW.voided_by_entry_id IS NOT NULL OR NEW.removal_state='approved')
  EXECUTE FUNCTION update_tally_inventory();
