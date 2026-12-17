-- The creation mutation is stable across bill edits. Its ID is unique only
-- within its own book. The entry_id exposed to clients is the transaction ID.
CREATE UNIQUE INDEX book_transactions_origin ON book_transactions(vault_id,id)
  WHERE base_revision=0;

ALTER TABLE tally_attachments
  ADD COLUMN bill_mutation_id uuid,
  ADD FOREIGN KEY (vault_id,bill_mutation_id)
    REFERENCES book_transactions(vault_id,mutation_id) ON DELETE CASCADE,
  DROP CONSTRAINT tally_attachments_check,
  ADD CONSTRAINT tally_attachment_parent
    CHECK (num_nonnulls(private_event_id,shared_entry_id,bill_mutation_id)=1);
CREATE INDEX tally_attachment_bill ON tally_attachments(vault_id,bill_mutation_id)
  WHERE bill_mutation_id IS NOT NULL;

-- Deleting the bill erases the files even on an older client. Paying off
-- its linked debt leaves the sale and its attachments intact.
CREATE FUNCTION remove_bill_attachments() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tally_attachments SET media=NULL,removed_at=NOW()
    WHERE vault_id=NEW.vault_id AND entry_id=NEW.id
      AND bill_mutation_id IS NOT NULL AND removed_at IS NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER remove_bill_attachments
  AFTER INSERT ON book_transactions FOR EACH ROW
  WHEN (NEW.is_current AND NEW.base_revision>0 AND (NEW.deleted OR NEW.bill IS NULL))
  EXECUTE FUNCTION remove_bill_attachments();
