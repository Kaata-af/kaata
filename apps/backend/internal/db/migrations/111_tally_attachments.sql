-- Media is not part of the signed event payload, tab evidence, snapshots or
-- public bill links. Private media belongs to the original creation event.
-- Shared media belongs to the shared entry and its source book, regardless
-- of which authorized side downloads it.
CREATE TABLE tally_attachments (
  id uuid PRIMARY KEY,
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  uploader_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  entry_id uuid NOT NULL,
  private_event_id uuid REFERENCES events(event_id) ON DELETE CASCADE,
  shared_entry_id uuid REFERENCES tab_entries(id) ON DELETE CASCADE,
  CHECK (num_nonnulls(private_event_id, shared_entry_id)=1),
  CHECK (shared_entry_id IS NULL OR shared_entry_id=entry_id),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','audio/mp4','audio/webm')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 4194304),
  media bytea,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  -- Keep an empty tombstone so a lost response/retry cannot undo removal.
  CHECK ((removed_at IS NULL) = (media IS NOT NULL)),
  CHECK (media IS NULL OR octet_length(media)=byte_size)
);
CREATE INDEX tally_attachment_private ON tally_attachments(private_event_id);
CREATE INDEX tally_attachment_shared ON tally_attachments(shared_entry_id);
CREATE INDEX tally_attachment_book ON tally_attachments(vault_id,entry_id);
CREATE INDEX tally_attachment_uploader ON tally_attachments(uploader_id);

-- Old clients can still delete/void a tally. Remove bytes in the same
-- transaction regardless of the client version or which write route ran.
CREATE FUNCTION remove_private_tally_media() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tally_attachments SET media=NULL,removed_at=NOW()
   WHERE vault_id=NEW.vault_id AND entry_id=NEW.target_id
     AND private_event_id IS NOT NULL AND removed_at IS NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER remove_private_tally_media
  AFTER INSERT ON events FOR EACH ROW
  WHEN (NEW.event_type='entry_deleted' AND NEW.redacted_at IS NULL)
  EXECUTE FUNCTION remove_private_tally_media();

CREATE FUNCTION remove_shared_tally_media() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tally_attachments SET media=NULL,removed_at=NOW()
   WHERE shared_entry_id=NEW.id AND removed_at IS NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER remove_shared_tally_media
  AFTER UPDATE OF voided_by_entry_id ON tab_entries FOR EACH ROW
  WHEN (NEW.voided_by_entry_id IS NOT NULL)
  EXECUTE FUNCTION remove_shared_tally_media();
