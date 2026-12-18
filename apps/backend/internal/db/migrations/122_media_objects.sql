-- New uploads can point to an immutable private object. Existing bytea
-- payloads, including permanent copies of previously issued bills, stay put.
CREATE TABLE media_objects (
    object_key text PRIMARY KEY,
    byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 4194304),
    sha256 bytea NOT NULL CHECK (octet_length(sha256)=32),
    created_at timestamptz NOT NULL DEFAULT now(),
    activated_at timestamptz,
    retired_at timestamptz
);
CREATE INDEX media_objects_retired ON media_objects(retired_at)
    WHERE retired_at IS NOT NULL;

-- A reservation counts against the normal book and tally limits but is
-- invisible until the upload succeeds. Existing delete/void triggers can
-- tombstone even a pending upload before it becomes visible.
ALTER TABLE tally_attachments
    ADD COLUMN object_key text REFERENCES media_objects(object_key),
    ADD COLUMN pending_until timestamptz,
    DROP CONSTRAINT tally_attachments_check2, -- removed_at vs inline media (111)
    ADD CONSTRAINT tally_attachment_storage CHECK (
        num_nonnulls(media,object_key) = CASE WHEN removed_at IS NULL THEN 1 ELSE 0 END
        AND (pending_until IS NULL OR object_key IS NOT NULL)
    );
CREATE UNIQUE INDEX tally_attachment_object ON tally_attachments(object_key)
    WHERE object_key IS NOT NULL;
CREATE INDEX tally_attachment_pending ON tally_attachments(pending_until)
    WHERE pending_until IS NOT NULL;

ALTER TABLE bill_media_copies
    ADD COLUMN object_key text REFERENCES media_objects(object_key),
    ALTER COLUMN media DROP NOT NULL,
    ADD CONSTRAINT bill_media_storage CHECK (num_nonnulls(media,object_key)=1);
CREATE INDEX bill_media_object ON bill_media_copies(object_key)
    WHERE object_key IS NOT NULL;

-- Cover explicit removals, older-client voids, expired reservations, account
-- cascades and archive purges in the same transaction as the source change.
-- Bills deliberately keep their own independent, permanent reference.
CREATE FUNCTION retire_tally_object() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' OR NEW.removed_at IS NOT NULL THEN
        UPDATE media_objects SET retired_at=clock_timestamp()
         WHERE object_key=OLD.object_key
           AND NOT EXISTS (SELECT 1 FROM bill_media_copies WHERE object_key=OLD.object_key);
        IF TG_OP='DELETE' THEN
            RETURN OLD;
        END IF;
        NEW.object_key := NULL;
        NEW.pending_until := NULL;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER retire_tally_object
    BEFORE UPDATE OF removed_at OR DELETE ON tally_attachments
    FOR EACH ROW WHEN (OLD.object_key IS NOT NULL)
    EXECUTE FUNCTION retire_tally_object();
