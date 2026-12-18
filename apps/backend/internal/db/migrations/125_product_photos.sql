-- A product keeps its original creation mutation across price, name and
-- archive changes. Both product and mutation IDs are local to a vault.
CREATE UNIQUE INDEX inventory_product_origin ON inventory_records(vault_id,id)
    WHERE kind='product' AND base_revision=0;

ALTER TABLE tally_attachments
    ADD COLUMN product_mutation_id uuid,
    ADD FOREIGN KEY (vault_id,product_mutation_id)
        REFERENCES inventory_records(vault_id,mutation_id) ON DELETE CASCADE,
    DROP CONSTRAINT tally_attachment_parent,
    ADD CONSTRAINT tally_attachment_parent
        CHECK (num_nonnulls(private_event_id,shared_entry_id,bill_mutation_id,product_mutation_id)=1),
    ADD CONSTRAINT product_photo_format
        CHECK (product_mutation_id IS NULL OR content_type='image/jpeg');

-- A replacement can reserve storage while the current photo remains live.
-- Only a successful activation transaction switches the displayed image.
CREATE UNIQUE INDEX product_photo_current ON tally_attachments(vault_id,product_mutation_id)
    WHERE product_mutation_id IS NOT NULL AND removed_at IS NULL AND pending_until IS NULL;
CREATE INDEX tally_attachment_product ON tally_attachments(vault_id,product_mutation_id)
    WHERE product_mutation_id IS NOT NULL;
